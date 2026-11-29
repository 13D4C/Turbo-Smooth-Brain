use std::io::Cursor;

use aws_sdk_s3::{Client, config::{Credentials, Region}, primitives::ByteStream};
use image::{ImageFormat, ImageReader, Limits};
use tokio::io::AsyncReadExt;

use crate::error::ApiError;

pub const MAX_IMAGE_BYTES: usize = 5 * 1024 * 1024;

#[derive(Clone)]
pub struct Silo { client: Client, bucket: String }

impl Silo {
    pub async fn connect() -> Result<Self, Box<dyn std::error::Error>> {
        let endpoint = std::env::var("SILO_ENDPOINT").unwrap_or_else(|_| "http://silo:9000".into());
        let bucket = std::env::var("SILO_BUCKET").unwrap_or_else(|_| "turbo-smooth-brain-images".into());
        let access = std::env::var("SILO_ACCESS_KEY")?;
        let secret = std::env::var("SILO_SECRET_KEY")?;
        let config = aws_sdk_s3::config::Builder::new()
            .behavior_version(aws_config::BehaviorVersion::latest())
            .region(Region::new(std::env::var("SILO_REGION").unwrap_or_else(|_| "us-east-1".into())))
            .endpoint_url(endpoint)
            .force_path_style(true)
            .credentials_provider(Credentials::new(access, secret, None, None, "silo"))
            .build();
        let store = Self { client: Client::from_conf(config), bucket };
        if let Err(error) = store.client.head_bucket().bucket(&store.bucket).send().await {
            if error.raw_response().is_none_or(|response| response.status().as_u16() != 404) {
                return Err(error.into());
            }
            if let Err(error) = store.client.create_bucket().bucket(&store.bucket).send().await {

                if store.client.head_bucket().bucket(&store.bucket).send().await.is_err() {
                    return Err(error.into());
                }
            }
        }
        tracing::info!(bucket = %store.bucket, "Silo image bucket is ready");
        Ok(store)
    }

    pub async fn put(&self, key: &str, bytes: Vec<u8>, content_type: &str) -> Result<(), ApiError> {
        self.client.put_object().bucket(&self.bucket).key(key)
            .content_type(content_type).body(ByteStream::from(bytes))
            .send().await.map_err(storage_error)?;
        Ok(())
    }

    pub async fn get(&self, key: &str) -> Result<Vec<u8>, ApiError> {
        let response = self.client.get_object().bucket(&self.bucket).key(key).send().await.map_err(storage_error)?;
        if response.content_length().is_some_and(|length| length < 0 || length as usize > MAX_IMAGE_BYTES) {
            return Err(ApiError::internal("ข้อมูลรูปภาพไม่สมบูรณ์"));
        }
        let mut bytes = Vec::new();
        response.body.into_async_read().take((MAX_IMAGE_BYTES + 1) as u64)
            .read_to_end(&mut bytes).await.map_err(storage_error)?;
        if bytes.len() > MAX_IMAGE_BYTES { return Err(ApiError::internal("ข้อมูลรูปภาพไม่สมบูรณ์")); }
        Ok(bytes)
    }

    pub async fn delete(&self, key: &str) -> Result<(), ApiError> {
        self.client.delete_object().bucket(&self.bucket).key(key).send().await.map_err(storage_error)?;
        Ok(())
    }
}

fn storage_error(error: impl std::fmt::Debug) -> ApiError {
    tracing::error!(error = ?error, "Silo image storage operation failed");
    ApiError::internal("ติดต่อที่เก็บรูปไม่ได้ กรุณาลองอีกครั้ง")
}

#[derive(Debug, PartialEq)]
pub struct ImageInfo {
    pub content_type: &'static str,
    pub extension: &'static str,
    pub width: u32,
    pub height: u32,
}

pub fn inspect_image(bytes: &[u8]) -> Result<ImageInfo, ApiError> {
    if bytes.is_empty() || bytes.len() > MAX_IMAGE_BYTES {
        return Err(ApiError::bad("รูปต้องมีขนาดไม่เกิน 5 MB และต้องไม่ใช่ไฟล์ว่าง"));
    }
    let format = image::guess_format(bytes).map_err(|_| ApiError::bad("ไฟล์นี้ไม่ใช่รูปภาพที่รองรับ"))?;
    let (content_type, extension) = match format {
        ImageFormat::Jpeg => ("image/jpeg", "jpg"),
        ImageFormat::Png => ("image/png", "png"),
        ImageFormat::Gif => ("image/gif", "gif"),
        ImageFormat::WebP => ("image/webp", "webp"),
        _ => return Err(ApiError::bad("รองรับเฉพาะ JPG, PNG, GIF และ WebP")),
    };
    let (width, height) = ImageReader::with_format(Cursor::new(bytes), format)
        .into_dimensions().map_err(|_| ApiError::bad("อ่านรูปไม่ได้ ไฟล์อาจเสียหาย"))?;
    if width == 0 || height == 0 || width > 8192 || height > 8192 || u64::from(width) * u64::from(height) > 20_000_000 {
        return Err(ApiError::bad("รูปต้องไม่เกิน 20 ล้านพิกเซล และแต่ละด้านไม่เกิน 8192 พิกเซล"));
    }
    let mut reader = ImageReader::with_format(Cursor::new(bytes), format);
    let mut limits = Limits::default();
    limits.max_image_width = Some(8192);
    limits.max_image_height = Some(8192);
    limits.max_alloc = Some(128 * 1024 * 1024);
    reader.limits(limits);
    reader.decode().map_err(|_| ApiError::bad("อ่านรูปไม่ได้ ไฟล์อาจเสียหายหรือมีความละเอียดสูงเกินไป"))?;
    Ok(ImageInfo { content_type, extension, width, height })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn png(width: u32, height: u32) -> Vec<u8> {
        let mut out = Cursor::new(Vec::new());
        image::DynamicImage::new_rgb8(width, height).write_to(&mut out, ImageFormat::Png).unwrap();
        out.into_inner()
    }

    #[test]
    fn detects_real_image_content_and_dimensions() {
        assert_eq!(inspect_image(&png(3, 2)).unwrap(), ImageInfo {
            content_type: "image/png", extension: "png", width: 3, height: 2,
        });
    }

    #[test]
    fn rejects_non_images_corrupt_files_and_oversized_uploads() {
        assert!(inspect_image(b"<svg xmlns='http://www.w3.org/2000/svg'/>").is_err());
        assert!(inspect_image(b"\x89PNG\r\n\x1a\ninvalid").is_err());
        assert!(inspect_image(&[]).is_err());
        assert!(inspect_image(&vec![0; MAX_IMAGE_BYTES + 1]).is_err());
        assert!(inspect_image(&png(8193, 1)).is_err());
    }
}
