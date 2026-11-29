use aws_sdk_dynamodb::{Client, types::{AttributeValue, AttributeDefinition, BillingMode, KeySchemaElement, KeyType, KeysAndAttributes, Put, ScalarAttributeType, TransactWriteItem}};
use serde::{Serialize, de::DeserializeOwned};
use crate::{error::ApiError, game::Room};
use std::time::Duration;

#[derive(Clone)]
pub struct Store { client: Client, table: String }

pub struct Document { pub pk: String, pub sk: String, pub data: serde_json::Value }
impl Document {
    pub fn new(pk: &str, sk: &str, data: &impl Serialize) -> Self {
        Self { pk: pk.into(), sk: sk.into(), data: serde_json::to_value(data).expect("serializable document") }
    }
}

impl Store {
    pub async fn connect() -> Result<Self, Box<dyn std::error::Error>> {
        let config = aws_config::load_defaults(aws_config::BehaviorVersion::latest()).await;
        let mut builder = aws_sdk_dynamodb::config::Builder::from(&config);
        if let Ok(endpoint) = std::env::var("DYNAMODB_ENDPOINT") { builder = builder.endpoint_url(endpoint); }
        let store = Self { client: Client::from_conf(builder.build()), table: std::env::var("DYNAMODB_TABLE").unwrap_or("turbo-smooth-brain".into()) };
        let auto_create = std::env::var("AUTO_CREATE_TABLE").as_deref() == Ok("true");
        tracing::info!(table = %store.table, "Waiting for DynamoDB table readiness (up to 120 seconds)");
        tokio::time::timeout(Duration::from_secs(120), store.wait_until_ready(auto_create))
            .await
            .map_err(|_| std::io::Error::new(
                std::io::ErrorKind::TimedOut,
                format!("DynamoDB table '{}' was not ready within 120 seconds; check DynamoDB logs, endpoint and credentials", store.table),
            ))??;
        Ok(store)
    }

    async fn wait_until_ready(&self, auto_create: bool) -> Result<(), Box<dyn std::error::Error>> {
        loop {
            match self.client.describe_table().table_name(&self.table).send().await {
                Ok(output) => {
                    if output.table().and_then(|t| t.table_status()).is_some_and(|s| s.as_str() == "ACTIVE") {
                        tracing::info!(table = %self.table, "DynamoDB table is ready");
                        return Ok(());
                    }
                    tracing::info!(table = %self.table, "DynamoDB table is not ACTIVE yet; retrying");
                },
                Err(error) if error.as_service_error().is_some_and(|e| e.is_resource_not_found_exception()) => {
                    if !auto_create { return Err(error.into()); }
                    let created = self.client.create_table().table_name(&self.table).billing_mode(BillingMode::PayPerRequest)
                        .attribute_definitions(AttributeDefinition::builder().attribute_name("pk").attribute_type(ScalarAttributeType::S).build()?)
                        .attribute_definitions(AttributeDefinition::builder().attribute_name("sk").attribute_type(ScalarAttributeType::S).build()?)
                        .key_schema(KeySchemaElement::builder().attribute_name("pk").key_type(KeyType::Hash).build()?)
                        .key_schema(KeySchemaElement::builder().attribute_name("sk").key_type(KeyType::Range).build()?)
                        .send().await;
                    match created {
                        Ok(_) => tracing::info!(table = %self.table, "Created DynamoDB table; waiting until ACTIVE"),
                        Err(error) if error.as_service_error().is_some_and(|e| e.is_resource_in_use_exception()) => {
                            tracing::info!(table = %self.table, "DynamoDB table is already being created; waiting");
                        },
                        Err(error) => {
                            if fatal_startup_code(error.as_service_error().and_then(|e| e.meta().code())) { return Err(error.into()); }
                            tracing::warn!(error = ?error, "DynamoDB table creation is not ready; retrying");
                        },
                    }
                },
                Err(error) => {
                    if fatal_startup_code(error.as_service_error().and_then(|e| e.meta().code())) { return Err(error.into()); }
                    tracing::warn!(error = ?error, "DynamoDB is not ready; retrying");
                },
            }
            tokio::time::sleep(Duration::from_secs(1)).await;
        }
    }

    pub async fn get<T: DeserializeOwned>(&self, pk: &str, sk: &str) -> Result<Option<T>, ApiError> {
        let out = self.client.get_item().table_name(&self.table).key("pk", s(pk)).key("sk", s(sk)).consistent_read(true).send().await.map_err(db_error)?;
        out.item.map(|item| decode(&item)).transpose()
    }

    pub async fn put(&self, doc: Document, unique: bool) -> Result<(), ApiError> {
        let mut query = self.client.put_item().table_name(&self.table).set_item(Some(self.item(doc)));
        if unique { query = query.condition_expression("attribute_not_exists(pk)"); }
        query.send().await.map_err(|e| {
            if e.as_service_error().is_some_and(|e| e.is_conditional_check_failed_exception()) { ApiError::conflict("ชื่อนี้ถูกใช้แล้ว") } else { db_error(e) }
        })?;
        Ok(())
    }

    pub async fn get_rooms(&self, codes: &[String]) -> Result<Vec<Room>, ApiError> {
        let codes: std::collections::HashSet<_> = codes.iter().collect();
        if codes.is_empty() { return Ok(vec![]); }
        if codes.len() > 100 { return Err(ApiError::internal("มีห้องในคำขอมากเกินไป")); }
        let keys = codes.into_iter().map(|code| [("pk".into(), s(&format!("ROOM#{code}"))), ("sk".into(), s("STATE"))].into()).collect();
        let request = KeysAndAttributes::builder().set_keys(Some(keys)).consistent_read(true).build().map_err(db_error)?;
        let mut pending = Some([(self.table.clone(), request)].into());
        let mut rooms = vec![];
        for attempt in 0..6 {
            let out = self.client.batch_get_item().set_request_items(pending.take()).send().await.map_err(db_error)?;
            for item in out.responses.unwrap_or_default().into_values().flatten() { rooms.push(decode(&item)?); }
            let mut unprocessed = out.unprocessed_keys.unwrap_or_default();
            unprocessed.retain(|_, request| !request.keys().is_empty());
            if unprocessed.is_empty() { return Ok(rooms); }
            pending = Some(unprocessed);
            if attempt < 5 { tokio::time::sleep(Duration::from_millis(25 * (1 << attempt))).await; }
        }
        Err(ApiError::internal("โหลดข้อมูลห้องไม่ครบ กรุณาลองอีกครั้ง"))
    }

    pub async fn delete(&self, pk: &str, sk: &str) -> Result<(), ApiError> {
        self.client.delete_item().table_name(&self.table).key("pk", s(pk)).key("sk", s(sk)).send().await.map_err(db_error)?; Ok(())
    }

    pub async fn query<T: DeserializeOwned>(&self, pk: &str, prefix: &str) -> Result<Vec<T>, ApiError> {
        let mut records = vec![];
        let mut cursor = None;
        loop {
            let out = self.client.query().table_name(&self.table).key_condition_expression("pk = :pk AND begins_with(sk, :prefix)")
                .expression_attribute_values(":pk", s(pk)).expression_attribute_values(":prefix", s(prefix))
                .consistent_read(true).set_exclusive_start_key(cursor).send().await.map_err(db_error)?;
            for item in out.items() { records.push(decode(item)?); }
            cursor = out.last_evaluated_key;
            if cursor.as_ref().is_none_or(|k| k.is_empty()) { break; }
        }
        Ok(records)
    }

    pub async fn query_recent<T: DeserializeOwned>(&self, pk: &str, prefix: &str, limit: i32) -> Result<Vec<T>, ApiError> {
        let out = self.client.query().table_name(&self.table)
            .key_condition_expression("pk = :pk AND begins_with(sk, :prefix)")
            .expression_attribute_values(":pk", s(pk)).expression_attribute_values(":prefix", s(prefix))
            .consistent_read(true).scan_index_forward(false).limit(limit).send().await.map_err(db_error)?;
        out.items().iter().map(decode).collect()
    }

    pub async fn save_room(&self, room: &mut Room, expected: Option<u64>, extras: Vec<Document>) -> Result<(), ApiError> {
        let revision = expected.map_or(0, |n| n + 1);
        let mut value = room.clone(); value.revision = revision;
        let mut item = self.item(Document::new(&format!("ROOM#{}", room.code), "STATE", &value));
        item.insert("revision".into(), AttributeValue::N(revision.to_string()));
        let mut put = Put::builder().table_name(&self.table).set_item(Some(item));
        put = match expected {
            Some(n) => put.condition_expression("revision = :rev").expression_attribute_values(":rev", AttributeValue::N(n.to_string())),
            None => put.condition_expression("attribute_not_exists(pk)"),
        };
        let mut writes = vec![TransactWriteItem::builder().put(put.build().map_err(db_error)?).build()];
        for doc in extras {
            let put = Put::builder().table_name(&self.table).set_item(Some(self.item(doc)))
                .condition_expression("attribute_not_exists(pk)").build().map_err(db_error)?;
            writes.push(TransactWriteItem::builder().put(put).build());
        }
        self.client.transact_write_items().set_transact_items(Some(writes)).send().await.map_err(|e| {
            let conditional = match e.as_service_error() {
                Some(aws_sdk_dynamodb::operation::transact_write_items::TransactWriteItemsError::TransactionCanceledException(error)) =>
                    error.cancellation_reasons().iter().any(|r| matches!(r.code(), Some("ConditionalCheckFailed" | "TransactionConflict"))),
                _ => false,
            };
            if conditional { ApiError::conflict("ห้องเพิ่งมีการเปลี่ยนแปลง กรุณาลองอีกครั้ง") } else { db_error(e) }
        })?;
        room.revision = revision;
        Ok(())
    }

    fn item(&self, doc: Document) -> std::collections::HashMap<String, AttributeValue> {
        [("pk".into(), s(&doc.pk)), ("sk".into(), s(&doc.sk)), ("data".into(), s(&doc.data.to_string()))].into()
    }
}

fn s(v: &str) -> AttributeValue { AttributeValue::S(v.into()) }
fn fatal_startup_code(code: Option<&str>) -> bool {
    matches!(code, Some("AccessDeniedException" | "UnrecognizedClientException" | "InvalidSignatureException" | "ValidationException" | "MissingAuthenticationTokenException"))
}
fn decode<T: DeserializeOwned>(item: &std::collections::HashMap<String, AttributeValue>) -> Result<T, ApiError> {
    let value = item.get("data").and_then(|v| v.as_s().ok()).ok_or_else(|| ApiError::internal("ข้อมูลในฐานข้อมูลไม่สมบูรณ์"))?;
    serde_json::from_str(value).map_err(db_error)
}
fn db_error(e: impl std::fmt::Debug) -> ApiError { tracing::error!(error=?e, "DynamoDB operation failed"); ApiError::internal("ฐานข้อมูลยังไม่พร้อม กรุณาลองอีกครั้ง") }

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{Json, Router, extract::State, http::{HeaderMap, StatusCode}, routing::post};
    use serde_json::{Value, json};
    use std::{collections::VecDeque, sync::Arc};
    use tokio::sync::Mutex;

    type Script = Arc<Mutex<VecDeque<(&'static str, StatusCode, Value)>>>;

    async fn fake_dynamodb(State(script): State<Script>, headers: HeaderMap) -> (StatusCode, Json<Value>) {
        let (action, status, body) = script.lock().await.pop_front().expect("unexpected DynamoDB request");
        let target = headers.get("x-amz-target").unwrap().to_str().unwrap();
        assert_eq!(target.rsplit('.').next(), Some(action));
        (status, Json(body))
    }

    async fn test_store(responses: Vec<(&'static str, StatusCode, Value)>) -> (Store, Script, tokio::task::JoinHandle<()>) {
        let script = Arc::new(Mutex::new(VecDeque::from(responses)));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let endpoint = format!("http://{}", listener.local_addr().unwrap());
        let app = Router::new().route("/", post(fake_dynamodb)).with_state(script.clone());
        let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap(); });
        let config = aws_sdk_dynamodb::config::Builder::new()
            .behavior_version(aws_config::BehaviorVersion::latest())
            .region(aws_sdk_dynamodb::config::Region::new("ap-southeast-1"))
            .credentials_provider(aws_sdk_dynamodb::config::Credentials::new("local", "local", None, None, "test"))
            .retry_config(aws_sdk_dynamodb::config::retry::RetryConfig::disabled())
            .endpoint_url(endpoint)
            .build();
        (Store { client: Client::from_conf(config), table: "test-table".into() }, script, server)
    }

    fn active() -> Value { json!({"Table":{"TableStatus":"ACTIVE"}}) }

    #[tokio::test]
    async fn batch_rooms_retries_unprocessed_keys_and_returns_all_rooms() {
        let a = Room::new("ABC234".into(), "A".into(), crate::game::Player { id: "a".into(), name: "A".into() });
        let b = Room::new("DEF567".into(), "B".into(), crate::game::Player { id: "b".into(), name: "B".into() });
        let (store, script, server) = test_store(vec![
            ("BatchGetItem", StatusCode::OK, json!({
                "Responses":{"test-table":[{"data":{"S":serde_json::to_string(&a).unwrap()}}]},
                "UnprocessedKeys":{"test-table":{"Keys":[{"pk":{"S":"ROOM#DEF567"},"sk":{"S":"STATE"}}],"ConsistentRead":true}}
            })),
            ("BatchGetItem", StatusCode::OK, json!({"Responses":{"test-table":[{"data":{"S":serde_json::to_string(&b).unwrap()}}]}})),
        ]).await;
        let rooms = store.get_rooms(&["ABC234".into(), "DEF567".into()]).await.unwrap();
        assert_eq!(rooms.len(), 2);
        assert_eq!(rooms[0].code, "ABC234"); assert_eq!(rooms[1].code, "DEF567");
        assert!(script.lock().await.is_empty());
        server.abort();
    }

    #[tokio::test]
    async fn startup_waits_for_active_table_instead_of_accepting_creating() {
        let (store, script, server) = test_store(vec![
            ("DescribeTable", StatusCode::OK, json!({"Table":{"TableStatus":"CREATING"}})),
            ("DescribeTable", StatusCode::OK, active()),
        ]).await;
        tokio::time::timeout(Duration::from_secs(5), store.wait_until_ready(false)).await.unwrap().unwrap();
        assert!(script.lock().await.is_empty());
        server.abort();
    }

    #[tokio::test]
    async fn startup_retries_a_temporarily_unavailable_database() {
        let (store, script, server) = test_store(vec![
            ("DescribeTable", StatusCode::INTERNAL_SERVER_ERROR, json!({"__type":"InternalServerError","message":"starting"})),
            ("DescribeTable", StatusCode::OK, active()),
        ]).await;
        tokio::time::timeout(Duration::from_secs(5), store.wait_until_ready(false)).await.unwrap().unwrap();
        assert!(script.lock().await.is_empty());
        server.abort();
    }

    #[tokio::test]
    async fn concurrent_table_creation_does_not_crash_startup() {
        let (store, script, server) = test_store(vec![
            ("DescribeTable", StatusCode::BAD_REQUEST, json!({"__type":"ResourceNotFoundException"})),
            ("CreateTable", StatusCode::BAD_REQUEST, json!({"__type":"ResourceInUseException"})),
            ("DescribeTable", StatusCode::OK, active()),
        ]).await;
        tokio::time::timeout(Duration::from_secs(5), store.wait_until_ready(true)).await.unwrap().unwrap();
        assert!(script.lock().await.is_empty());
        server.abort();
    }

    #[tokio::test]
    async fn missing_table_with_auto_create_disabled_fails_instead_of_claiming_ready() {
        let (store, script, server) = test_store(vec![
            ("DescribeTable", StatusCode::BAD_REQUEST, json!({"__type":"ResourceNotFoundException"})),
        ]).await;
        assert!(store.wait_until_ready(false).await.is_err());
        assert!(script.lock().await.is_empty());
        server.abort();
    }

    #[tokio::test]
    async fn readiness_wait_can_be_bounded_by_startup_deadline() {
        let (store, _, server) = test_store(vec![
            ("DescribeTable", StatusCode::OK, json!({"Table":{"TableStatus":"CREATING"}})),
        ]).await;
        assert!(tokio::time::timeout(Duration::from_millis(100), store.wait_until_ready(false)).await.is_err());
        server.abort();
    }
}

