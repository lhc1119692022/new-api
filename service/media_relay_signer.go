package service

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha1"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"mime"
	"net/http"
	"net/url"
	"path"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/setting/operation_setting"
)

const emptySHA256Hex = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"

// ErrMediaCopyRejected 仅表示未发出复制请求或存储明确拒绝了复制，可立即释放预占。
var ErrMediaCopyRejected = errors.New("media object copy rejected")

// PresignedMediaUpload 描述签发给浏览器直传对象存储的上传参数
type PresignedMediaUpload struct {
	ObjectKey     string            `json:"object_key"`
	UploadURL     string            `json:"upload_url"`
	UploadMethod  string            `json:"upload_method"`
	UploadHeaders map[string]string `json:"upload_headers"`
	PublicURL     string            `json:"public_url"`
	SignedUntil   int64             `json:"signed_until"`
}

// MediaRelayConnectivityResult 描述后台测试存储桶连接的结果
type MediaRelayConnectivityResult struct {
	Reachable  bool   `json:"reachable"`
	StatusCode int    `json:"status_code"`
	Provider   string `json:"provider"`
	Region     string `json:"region"`
	Endpoint   string `json:"endpoint"`
	PublicBase string `json:"public_base"`
	LatencyMS  int64  `json:"latency_ms"`
	Diagnostic string `json:"diagnostic"`
}

// BuildMediaRelayObjectKey 为上传素材生成安全、隔离且可按日期清理的对象路径
func BuildMediaRelayObjectKey(prefix string, userId int, dateKey string, sha256Hex string, fileName string, contentType string) string {
	cleanPrefix := strings.Trim(strings.TrimSpace(prefix), "/")
	if cleanPrefix == "" {
		cleanPrefix = operation_setting.DefaultMediaRelayKeyPrefix
	}
	dayCompact := strings.ReplaceAll(dateKey, "-", "")
	if dayCompact == "" {
		dayCompact = time.Now().UTC().Format("20060102")
	}
	hashPart := sanitizeMediaHexPrefix(sha256Hex, 16)
	if hashPart == "" {
		hashPart = randomMediaHex(8)
	}
	ext := resolveMediaExtension(fileName, contentType)
	randPart := randomMediaHex(16)
	return fmt.Sprintf("%s/u%d/%s/%s-%s%s", cleanPrefix, userId, dayCompact, hashPart, randPart, ext)
}

// BuildTaskArtifactObjectKey 为异步任务成品生成位于 KeyPrefix 下的安全对象路径，
// 自动复用同一套 RAM 权限、Bucket 读策略、自定义域名与 1 天生命周期规则。
func BuildTaskArtifactObjectKey(prefix, dateKey, taskID, artifactKey, contentType string) string {
	cleanPrefix := strings.Trim(strings.TrimSpace(prefix), "/")
	if cleanPrefix == "" {
		cleanPrefix = operation_setting.DefaultMediaRelayKeyPrefix
	}
	dayCompact := strings.ReplaceAll(strings.TrimSpace(dateKey), "-", "")
	if dayCompact == "" {
		dayCompact = time.Now().UTC().Format("20060102")
	}
	taskStem := sanitizeTaskArtifactSegment(taskID, "task", 64)
	keyStem := sanitizeTaskArtifactSegment(artifactKey, "artifact", 48)
	ext := resolveMediaExtension("", contentType)
	randPart := randomMediaHex(16)
	return fmt.Sprintf("%s/task-artifacts/%s/%s-%s/%s%s", cleanPrefix, dayCompact, taskStem, randPart, keyStem, ext)
}

func sanitizeTaskArtifactSegment(raw, fallback string, maxLen int) string {
	var b strings.Builder
	for _, ch := range strings.TrimSpace(raw) {
		if (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9') || ch == '-' || ch == '_' {
			b.WriteRune(ch)
			if b.Len() >= maxLen {
				break
			}
		}
	}
	if b.Len() == 0 {
		return fallback
	}
	return b.String()
}

func sanitizeMediaHexPrefix(raw string, maxLen int) string {
	cleaned := strings.ToLower(strings.TrimSpace(raw))
	var b strings.Builder
	for _, r := range cleaned {
		if (r >= '0' && r <= '9') || (r >= 'a' && r <= 'f') {
			b.WriteRune(r)
			if b.Len() >= maxLen {
				break
			}
		}
	}
	return b.String()
}

func randomMediaHex(byteLen int) string {
	buf := make([]byte, byteLen)
	if _, err := rand.Read(buf); err != nil {
		return fmt.Sprintf("%x", time.Now().UnixNano())
	}
	return hex.EncodeToString(buf)
}

func resolveMediaExtension(fileName string, contentType string) string {
	ext := strings.ToLower(strings.TrimSpace(path.Ext(fileName)))
	if isSafeMediaExt(ext) {
		return ext
	}
	mimeType := strings.ToLower(strings.TrimSpace(strings.Split(contentType, ";")[0]))
	switch mimeType {
	case "image/jpeg", "image/jpg":
		return ".jpg"
	case "image/png":
		return ".png"
	case "image/webp":
		return ".webp"
	case "image/gif":
		return ".gif"
	case "video/mp4":
		return ".mp4"
	case "video/quicktime":
		return ".mov"
	case "video/webm":
		return ".webm"
	case "audio/mpeg":
		return ".mp3"
	case "audio/wav", "audio/x-wav":
		return ".wav"
	case "audio/mp4", "audio/m4a":
		return ".m4a"
	case "audio/ogg":
		return ".ogg"
	}
	if exts, err := mime.ExtensionsByType(mimeType); err == nil && len(exts) > 0 {
		candidate := strings.ToLower(exts[0])
		if isSafeMediaExt(candidate) {
			return candidate
		}
	}
	return ".bin"
}

var allowedMediaRelayExtensions = map[string]struct{}{
	".png":  {},
	".jpg":  {},
	".jpeg": {},
	".webp": {},
	".gif":  {},
	".bmp":  {},
	".avif": {},
	".mp4":  {},
	".mov":  {},
	".webm": {},
	".mkv":  {},
	".m4v":  {},
	".mp3":  {},
	".wav":  {},
	".m4a":  {},
	".ogg":  {},
	".flac": {},
	".aac":  {},
	".opus": {},
	".pdf":  {},
	".bin":  {},
}

func ValidateMediaRelayContentType(raw string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return "application/octet-stream", nil
	}
	mediaType, _, err := mime.ParseMediaType(trimmed)
	if err != nil {
		return "", fmt.Errorf("invalid content type")
	}
	mediaType = strings.ToLower(strings.TrimSpace(mediaType))
	switch mediaType {
	case "image/png", "image/jpeg", "image/jpg", "image/webp", "image/gif", "image/bmp", "image/avif",
		"application/pdf", "application/octet-stream":
		if mediaType == "image/jpg" {
			return "image/jpeg", nil
		}
		return mediaType, nil
	}
	if strings.HasPrefix(mediaType, "video/") || strings.HasPrefix(mediaType, "audio/") {
		return mediaType, nil
	}
	return "", fmt.Errorf("unsupported media content type %q", mediaType)
}

func IsUserMediaRelayObjectKey(prefix string, userID int, objectKey string) bool {
	if userID <= 0 {
		return false
	}
	cleanKey := strings.TrimLeft(strings.TrimSpace(objectKey), "/")
	if cleanKey == "" || strings.Contains(cleanKey, "\\") {
		return false
	}
	for segment := range strings.SplitSeq(cleanKey, "/") {
		if segment == "" || segment == "." || segment == ".." {
			return false
		}
	}
	cleanPrefix := strings.Trim(strings.TrimSpace(prefix), "/")
	if cleanPrefix == "" {
		cleanPrefix = operation_setting.DefaultMediaRelayKeyPrefix
	}
	requiredPrefix := fmt.Sprintf("%s/u%d/", cleanPrefix, userID)
	return strings.HasPrefix(cleanKey, requiredPrefix)
}

func isSafeMediaExt(ext string) bool {
	_, ok := allowedMediaRelayExtensions[strings.ToLower(strings.TrimSpace(ext))]
	return ok
}

// BuildMediaPublicURL 根据自定义公网域名或存储桶默认域名拼接公网只读地址
func BuildMediaPublicURL(cfg operation_setting.MediaRelaySetting, objectKey string) (string, error) {
	normalized := cfg.Normalized()
	cleanKey := strings.TrimLeft(objectKey, "/")
	if normalized.PublicBaseURL != "" {
		return strings.TrimRight(normalized.PublicBaseURL, "/") + "/" + encodeObjectPath(cleanKey), nil
	}
	host, scheme, err := resolveBucketEndpoint(normalized)
	if err != nil {
		return "", err
	}
	if normalized.Provider == operation_setting.MediaRelayProviderS3 && normalized.ForcePathStyle {
		return fmt.Sprintf("%s://%s/%s/%s", scheme, host, normalized.Bucket, encodeObjectPath(cleanKey)), nil
	}
	return fmt.Sprintf("%s://%s/%s", scheme, host, encodeObjectPath(cleanKey)), nil
}

// ExtractMediaRelayObjectKeyFromPublicURL 判断公网 URL 是否指向当前配置的媒体中转存储桶，并安全提取对象 Key
func ExtractMediaRelayObjectKeyFromPublicURL(cfg operation_setting.MediaRelaySetting, rawURL string) (string, bool) {
	normalized := cfg.Normalized()
	if !normalized.IsReady() {
		return "", false
	}
	parsed, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil || parsed == nil || parsed.Host == "" {
		return "", false
	}
	scheme := strings.ToLower(parsed.Scheme)
	if scheme != "https" && scheme != "http" {
		return "", false
	}
	unescapedPath, err := url.PathUnescape(parsed.EscapedPath())
	if err != nil {
		unescapedPath = parsed.Path
	}

	matchPrefix := func(baseRaw string) (string, bool) {
		baseParsed, parseErr := url.Parse(strings.TrimRight(strings.TrimSpace(baseRaw), "/"))
		if parseErr != nil || baseParsed == nil || baseParsed.Host == "" {
			return "", false
		}
		if !strings.EqualFold(baseParsed.Host, parsed.Host) {
			return "", false
		}
		basePath := strings.TrimRight(baseParsed.Path, "/")
		if basePath != "" {
			if !strings.HasPrefix(unescapedPath, basePath+"/") {
				return "", false
			}
			return strings.TrimLeft(strings.TrimPrefix(unescapedPath, basePath), "/"), true
		}
		return strings.TrimLeft(unescapedPath, "/"), true
	}

	candidateKey, matched := matchPrefix(MediaDownloadURL(""))
	if !matched && normalized.PublicBaseURL != "" {
		candidateKey, matched = matchPrefix(normalized.PublicBaseURL)
	}
	if !matched {
		if host, bucketScheme, resolveErr := resolveBucketEndpoint(normalized); resolveErr == nil {
			base := fmt.Sprintf("%s://%s", bucketScheme, host)
			if normalized.Provider == operation_setting.MediaRelayProviderS3 && normalized.ForcePathStyle {
				base = fmt.Sprintf("%s/%s", base, normalized.Bucket)
			}
			candidateKey, matched = matchPrefix(base)
		}
	}
	if !matched || candidateKey == "" || strings.Contains(candidateKey, "\\") {
		return "", false
	}
	for _, segment := range strings.Split(candidateKey, "/") {
		if segment == "" || segment == "." || segment == ".." {
			return "", false
		}
	}
	cleanPrefix := strings.Trim(normalized.KeyPrefix, "/")
	if cleanPrefix != "" && candidateKey != cleanPrefix && !strings.HasPrefix(candidateKey, cleanPrefix+"/") {
		return "", false
	}
	return candidateKey, true
}

// ReadMediaRelayObjectBytes 从已配置的媒体中转存储桶直接签发读取对象字节
func ReadMediaRelayObjectBytes(
	ctx context.Context,
	cfg operation_setting.MediaRelaySetting,
	objectKey string,
	maxBytes int64,
) ([]byte, string, error) {
	normalized := cfg.Normalized()
	if !normalized.IsReady() {
		return nil, "", ErrTaskArtifactStoreDisabled
	}
	if maxBytes <= 0 {
		maxBytes = 32 << 20
	}
	req, err := BuildSignedMediaRelayObjectRequest(ctx, normalized, http.MethodGet, objectKey, nil)
	if err != nil {
		return nil, "", err
	}
	client := &http.Client{Timeout: 60 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return nil, "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, "", fmt.Errorf("object storage GET returned HTTP %d", resp.StatusCode)
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, maxBytes+1))
	if err != nil {
		return nil, "", err
	}
	if int64(len(data)) > maxBytes {
		return nil, "", fmt.Errorf("media relay object exceeds %d bytes", maxBytes)
	}
	contentType := strings.TrimSpace(strings.Split(resp.Header.Get("Content-Type"), ";")[0])
	if contentType == "" || contentType == "application/octet-stream" {
		if len(data) > 0 {
			detected := http.DetectContentType(data)
			if detected != "" && detected != "application/octet-stream" {
				contentType = detected
			}
		}
	}
	return data, contentType, nil
}
func resolveBucketEndpoint(cfg operation_setting.MediaRelaySetting) (host string, scheme string, err error) {
	parsed, err := url.Parse(cfg.Endpoint)
	if err != nil || parsed == nil || parsed.Host == "" {
		return "", "", fmt.Errorf("invalid storage endpoint %q", cfg.Endpoint)
	}
	scheme = parsed.Scheme
	if scheme == "" {
		scheme = "https"
	}
	baseHost := parsed.Host
	if cfg.Provider == operation_setting.MediaRelayProviderS3 && cfg.ForcePathStyle {
		return baseHost, scheme, nil
	}
	lowerBucketPrefix := strings.ToLower(cfg.Bucket) + "."
	if strings.HasPrefix(strings.ToLower(baseHost), lowerBucketPrefix) {
		return baseHost, scheme, nil
	}
	return cfg.Bucket + "." + baseHost, scheme, nil
}

func encodeObjectPath(objectKey string) string {
	parts := strings.Split(strings.TrimLeft(objectKey, "/"), "/")
	for i, part := range parts {
		parts[i] = awsURIEncode(part)
	}
	return strings.Join(parts, "/")
}

func awsURIEncode(s string) string {
	var b strings.Builder
	for i := 0; i < len(s); i++ {
		ch := s[i]
		if (ch >= 'A' && ch <= 'Z') ||
			(ch >= 'a' && ch <= 'z') ||
			(ch >= '0' && ch <= '9') ||
			ch == '-' || ch == '_' || ch == '.' || ch == '~' {
			b.WriteByte(ch)
		} else {
			b.WriteString(fmt.Sprintf("%%%02X", ch))
		}
	}
	return b.String()
}

// PresignMediaPutUpload 签发浏览器直传 PUT 预签名地址（原生支持阿里云 OSS 与标准 S3 V4）
func PresignMediaPutUpload(cfg operation_setting.MediaRelaySetting, objectKey string, contentType string, now time.Time) (*PresignedMediaUpload, error) {
	return PresignMediaPutUploadWithSize(cfg, objectKey, contentType, 0, now)
}

func PresignMediaPutUploadWithSize(cfg operation_setting.MediaRelaySetting, objectKey string, contentType string, sizeBytes int64, now time.Time) (*PresignedMediaUpload, error) {
	normalized := cfg.Normalized()
	if !normalized.IsReady() {
		return nil, fmt.Errorf("media relay storage is not fully configured")
	}
	cleanKey := strings.TrimLeft(objectKey, "/")
	mimeType, err := ValidateMediaRelayContentType(contentType)
	if err != nil {
		return nil, err
	}
	publicURL, err := BuildMediaPublicURL(normalized, cleanKey)
	if err != nil {
		return nil, err
	}
	expiresAt := now.UTC().Add(time.Duration(normalized.PresignTTLSeconds) * time.Second)

	var uploadURL string
	if normalized.Provider == operation_setting.MediaRelayProviderS3 {
		uploadURL, err = presignS3V4Put(normalized, cleanKey, mimeType, sizeBytes, now.UTC(), normalized.PresignTTLSeconds)
	} else {
		uploadURL, err = presignAliyunOSSV1Put(normalized, cleanKey, mimeType, expiresAt.Unix())
	}
	if err != nil {
		return nil, err
	}
	return &PresignedMediaUpload{
		ObjectKey:    cleanKey,
		UploadURL:    uploadURL,
		UploadMethod: http.MethodPut,
		UploadHeaders: map[string]string{
			"Content-Type": mimeType,
		},
		PublicURL:   publicURL,
		SignedUntil: expiresAt.Unix(),
	}, nil
}

func presignAliyunOSSV1Put(cfg operation_setting.MediaRelaySetting, objectKey string, contentType string, expiresUnix int64) (string, error) {
	host, scheme, err := resolveBucketEndpoint(cfg)
	if err != nil {
		return "", err
	}
	expiresStr := strconv.FormatInt(expiresUnix, 10)
	canonicalResource := "/" + cfg.Bucket + "/" + objectKey
	stringToSign := "PUT\n\n" + contentType + "\n" + expiresStr + "\n" + canonicalResource
	mac := hmac.New(sha1.New, []byte(cfg.AccessKeySecret))
	mac.Write([]byte(stringToSign))
	signature := base64.StdEncoding.EncodeToString(mac.Sum(nil))

	query := url.Values{}
	query.Set("OSSAccessKeyId", cfg.AccessKeyId)
	query.Set("Expires", expiresStr)
	query.Set("Signature", signature)
	return fmt.Sprintf("%s://%s/%s?%s", scheme, host, encodeObjectPath(objectKey), query.Encode()), nil
}

func presignS3V4Put(cfg operation_setting.MediaRelaySetting, objectKey string, contentType string, sizeBytes int64, nowUTC time.Time, ttlSeconds int) (string, error) {
	host, scheme, err := resolveBucketEndpoint(cfg)
	if err != nil {
		return "", err
	}
	amzDate := nowUTC.Format("20060102T150405Z")
	dateStamp := nowUTC.Format("20060102")
	credentialScope := fmt.Sprintf("%s/%s/s3/aws4_request", dateStamp, cfg.Region)
	canonicalURI := "/" + encodeObjectPath(objectKey)
	if cfg.ForcePathStyle {
		canonicalURI = "/" + awsURIEncode(cfg.Bucket) + "/" + encodeObjectPath(objectKey)
	}

	signedHeaders := "content-type;host"
	canonicalHeaders := fmt.Sprintf("content-type:%s\nhost:%s\n", contentType, host)
	if sizeBytes > 0 {
		signedHeaders = "content-length;content-type;host"
		canonicalHeaders = fmt.Sprintf("content-length:%d\ncontent-type:%s\nhost:%s\n", sizeBytes, contentType, host)
	}

	params := map[string]string{
		"X-Amz-Algorithm":     "AWS4-HMAC-SHA256",
		"X-Amz-Credential":    cfg.AccessKeyId + "/" + credentialScope,
		"X-Amz-Date":          amzDate,
		"X-Amz-Expires":       strconv.Itoa(ttlSeconds),
		"X-Amz-SignedHeaders": signedHeaders,
	}
	canonicalQuery := buildAWSV4CanonicalQuery(params)
	canonicalRequest := strings.Join([]string{
		http.MethodPut,
		canonicalURI,
		canonicalQuery,
		canonicalHeaders,
		signedHeaders,
		"UNSIGNED-PAYLOAD",
	}, "\n")

	stringToSign := strings.Join([]string{
		"AWS4-HMAC-SHA256",
		amzDate,
		credentialScope,
		sha256HexString(canonicalRequest),
	}, "\n")
	signingKey := deriveAWSV4SigningKey(cfg.AccessKeySecret, dateStamp, cfg.Region, "s3")
	signature := hex.EncodeToString(hmacSHA256Bytes(signingKey, stringToSign))

	return fmt.Sprintf("%s://%s%s?%s&X-Amz-Signature=%s", scheme, host, canonicalURI, canonicalQuery, signature), nil
}

func buildAWSV4CanonicalQuery(params map[string]string) string {
	keys := make([]string, 0, len(params))
	for k := range params {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	pairs := make([]string, 0, len(keys))
	for _, k := range keys {
		pairs = append(pairs, awsURIEncode(k)+"="+awsURIEncode(params[k]))
	}
	return strings.Join(pairs, "&")
}

func deriveAWSV4SigningKey(secretKey, dateStamp, region, serviceName string) []byte {
	kDate := hmacSHA256Bytes([]byte("AWS4"+secretKey), dateStamp)
	kRegion := hmacSHA256Bytes(kDate, region)
	kService := hmacSHA256Bytes(kRegion, serviceName)
	return hmacSHA256Bytes(kService, "aws4_request")
}

func hmacSHA256Bytes(key []byte, data string) []byte {
	mac := hmac.New(sha256.New, key)
	mac.Write([]byte(data))
	return mac.Sum(nil)
}

func sha256HexString(data string) string {
	sum := sha256.Sum256([]byte(data))
	return hex.EncodeToString(sum[:])
}

// TestMediaRelayBucketConnectivity 向配置的存储桶发起一次轻量签名 HEAD 探测，校验连通性与签名凭证
func TestMediaRelayBucketConnectivity(ctx context.Context, cfg operation_setting.MediaRelaySetting) (*MediaRelayConnectivityResult, error) {
	normalized := cfg.Normalized()
	normalized.Enabled = true
	if err := normalized.Validate(); err != nil {
		return nil, err
	}
	host, scheme, err := resolveBucketEndpoint(normalized)
	if err != nil {
		return nil, err
	}
	probeKey := strings.Trim(normalized.KeyPrefix, "/") + "/.magicanva-connectivity-probe"
	publicBase, err := BuildMediaPublicURL(normalized, "")
	if err != nil {
		publicBase = ""
	}
	publicBase = strings.TrimRight(publicBase, "/")

	var req *http.Request
	nowUTC := time.Now().UTC()
	if normalized.Provider == operation_setting.MediaRelayProviderS3 {
		req, err = buildSignedS3V4HeadRequest(ctx, normalized, host, scheme, probeKey, nowUTC)
	} else {
		req, err = buildSignedAliyunOSSV1HeadRequest(ctx, normalized, host, scheme, probeKey, nowUTC)
	}
	if err != nil {
		return nil, err
	}

	client := &http.Client{Timeout: 8 * time.Second}
	start := time.Now()
	resp, err := client.Do(req)
	latency := time.Since(start).Milliseconds()
	result := &MediaRelayConnectivityResult{
		Provider:   normalized.Provider,
		Region:     normalized.Region,
		Endpoint:   normalized.Endpoint,
		PublicBase: publicBase,
		LatencyMS:  latency,
	}
	if err != nil {
		result.Reachable = false
		result.Diagnostic = fmt.Sprintf("Unable to reach storage endpoint: %v", err)
		return result, nil
	}
	defer resp.Body.Close()
	result.StatusCode = resp.StatusCode

	switch {
	case resp.StatusCode == http.StatusOK || resp.StatusCode == http.StatusNotFound:
		result.Reachable = true
		result.Diagnostic = "Bucket reachable and signature accepted"
	case resp.StatusCode == http.StatusForbidden:
		result.Reachable = false
		result.Diagnostic = "Signature rejected (HTTP 403): check AccessKey ID/Secret, bucket name, region, or RAM permissions"
	default:
		result.Reachable = false
		result.Diagnostic = fmt.Sprintf("Storage endpoint returned HTTP %d", resp.StatusCode)
	}
	return result, nil
}

func buildSignedAliyunOSSV1HeadRequest(ctx context.Context, cfg operation_setting.MediaRelaySetting, host, scheme, objectKey string, nowUTC time.Time) (*http.Request, error) {
	targetURL := fmt.Sprintf("%s://%s/%s", scheme, host, encodeObjectPath(objectKey))
	req, err := http.NewRequestWithContext(ctx, http.MethodHead, targetURL, nil)
	if err != nil {
		return nil, err
	}
	dateHeader := nowUTC.Format(http.TimeFormat)
	canonicalResource := "/" + cfg.Bucket + "/" + strings.TrimLeft(objectKey, "/")
	stringToSign := "HEAD\n\n\n" + dateHeader + "\n" + canonicalResource
	mac := hmac.New(sha1.New, []byte(cfg.AccessKeySecret))
	mac.Write([]byte(stringToSign))
	signature := base64.StdEncoding.EncodeToString(mac.Sum(nil))
	req.Header.Set("Date", dateHeader)
	req.Header.Set("Authorization", fmt.Sprintf("OSS %s:%s", cfg.AccessKeyId, signature))
	return req, nil
}

func buildSignedS3V4HeadRequest(ctx context.Context, cfg operation_setting.MediaRelaySetting, host, scheme, objectKey string, nowUTC time.Time) (*http.Request, error) {
	canonicalURI := "/" + encodeObjectPath(objectKey)
	if cfg.ForcePathStyle {
		canonicalURI = "/" + awsURIEncode(cfg.Bucket) + "/" + encodeObjectPath(objectKey)
	}
	targetURL := fmt.Sprintf("%s://%s%s", scheme, host, canonicalURI)
	req, err := http.NewRequestWithContext(ctx, http.MethodHead, targetURL, nil)
	if err != nil {
		return nil, err
	}
	amzDate := nowUTC.Format("20060102T150405Z")
	dateStamp := nowUTC.Format("20060102")
	credentialScope := fmt.Sprintf("%s/%s/s3/aws4_request", dateStamp, cfg.Region)
	signedHeaders := "host;x-amz-content-sha256;x-amz-date"
	canonicalHeaders := fmt.Sprintf("host:%s\nx-amz-content-sha256:%s\nx-amz-date:%s\n", host, emptySHA256Hex, amzDate)
	canonicalRequest := strings.Join([]string{
		http.MethodHead,
		canonicalURI,
		"",
		canonicalHeaders,
		signedHeaders,
		emptySHA256Hex,
	}, "\n")
	stringToSign := strings.Join([]string{
		"AWS4-HMAC-SHA256",
		amzDate,
		credentialScope,
		sha256HexString(canonicalRequest),
	}, "\n")
	signingKey := deriveAWSV4SigningKey(cfg.AccessKeySecret, dateStamp, cfg.Region, "s3")
	signature := hex.EncodeToString(hmacSHA256Bytes(signingKey, stringToSign))
	req.Header.Set("x-amz-date", amzDate)
	req.Header.Set("x-amz-content-sha256", emptySHA256Hex)
	req.Header.Set("Authorization", fmt.Sprintf(
		"AWS4-HMAC-SHA256 Credential=%s/%s, SignedHeaders=%s, Signature=%s",
		cfg.AccessKeyId, credentialScope, signedHeaders, signature,
	))
	return req, nil
}

// UploadMediaRelayObject 服务端直传对象至配置的阿里云 OSS / S3 存储桶并返回公网只读地址
func UploadMediaRelayObject(
	ctx context.Context,
	cfg operation_setting.MediaRelaySetting,
	objectKey string,
	contentType string,
	body io.ReadSeeker,
	size int64,
	payloadSHA256Hex string,
) (string, error) {
	normalized := cfg.Normalized()
	if !normalized.IsReady() {
		return "", fmt.Errorf("media relay storage is not fully configured")
	}
	if body == nil || size < 0 {
		return "", fmt.Errorf("invalid object upload body")
	}
	cleanKey := strings.TrimLeft(strings.TrimSpace(objectKey), "/")
	if cleanKey == "" {
		return "", fmt.Errorf("object key is required")
	}
	mimeType := strings.TrimSpace(contentType)
	if mimeType == "" {
		mimeType = "application/octet-stream"
	}
	if _, err := body.Seek(0, io.SeekStart); err != nil {
		return "", err
	}
	req, err := buildSignedMediaPutRequest(ctx, normalized, cleanKey, mimeType, body, size, payloadSHA256Hex, "")
	if err != nil {
		return "", err
	}
	client := &http.Client{Timeout: 5 * time.Minute}
	resp, err := client.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode < http.StatusOK || resp.StatusCode >= http.StatusMultipleChoices {
		errSnippet, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
		return "", fmt.Errorf("object storage PUT failed (HTTP %d): %s", resp.StatusCode, strings.TrimSpace(string(errSnippet)))
	}
	return BuildMediaPublicURL(normalized, cleanKey)
}

// CopyMediaObject 在相同存储服务的不同桶间复制对象。除 ErrMediaCopyRejected 外，
// 失败时目标可能已经写入，调用方必须保留预占并在之后复查。
func CopyMediaObject(ctx context.Context, source, destination operation_setting.MediaRelaySetting, sourceKey, destinationKey, contentType string, size int64) error {
	source = source.Normalized()
	destination = destination.Normalized()
	if !validMediaCopyStorage(source) || !validMediaCopyStorage(destination) ||
		strings.EqualFold(source.Bucket, destination.Bucket) || source.Provider != destination.Provider ||
		source.Endpoint != destination.Endpoint || source.Region != destination.Region || source.ForcePathStyle != destination.ForcePathStyle ||
		source.AccessKeyId != destination.AccessKeyId || source.AccessKeySecret != destination.AccessKeySecret {
		return fmt.Errorf("%w: incompatible storage settings", ErrMediaCopyRejected)
	}
	if size <= 0 || !validMediaCopyKey(sourceKey) || !validMediaCopyKey(destinationKey) {
		return fmt.Errorf("%w: invalid object key or size", ErrMediaCopyRejected)
	}
	// 已保存的提示词为纯文本；该类型只用于私有原件之间的复制，不开放给中转直传。
	mimeType := contentType
	if contentType != "text/plain" {
		var err error
		mimeType, err = ValidateMediaRelayContentType(contentType)
		if err != nil {
			return fmt.Errorf("%w: invalid content type", ErrMediaCopyRejected)
		}
	}

	// CopyObject 的 PUT 只携带源路径，签名的是空请求体，不是原件的大小或摘要。
	copySource := "/" + source.Bucket + "/" + encodeObjectPath(sourceKey)
	req, err := buildSignedMediaPutRequest(ctx, destination, destinationKey, mimeType, nil, 0, emptySHA256Hex, copySource)
	if err != nil {
		return fmt.Errorf("%w: cannot sign copy request", ErrMediaCopyRejected)
	}
	client := &http.Client{
		Timeout:       5 * time.Minute,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
	resp, err := client.Do(req)
	if err != nil {
		return err
	}
	if err := checkMediaCopyResult(resp); err != nil {
		return err
	}

	// 目标 HEAD 即使返回 404 也不能推断先前的 PUT 没有写入。
	headCtx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	head, err := BuildSignedMediaRelayObjectRequest(headCtx, destination, http.MethodHead, destinationKey, nil)
	if err != nil {
		return err
	}
	resp, err = client.Do(head)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK || resp.ContentLength != size {
		return fmt.Errorf("object storage copy not confirmed by HEAD (HTTP %d, size %d, expected %d)", resp.StatusCode, resp.ContentLength, size)
	}
	return nil
}

func validMediaCopyStorage(cfg operation_setting.MediaRelaySetting) bool {
	// 桶名原样用于 Host 和复制源的首段，不能包含路径分隔符或 URL 用户信息。
	return cfg.IsReady() && cfg.Validate() == nil && strings.Trim(cfg.Bucket, ".-") == cfg.Bucket && awsURIEncode(cfg.Bucket) == cfg.Bucket
}

func validMediaCopyKey(key string) bool {
	return key != "." && fs.ValidPath(key) && key == strings.TrimSpace(key) && !strings.ContainsAny(key, "\\\x00\r\n")
}

func checkMediaCopyResult(resp *http.Response) error {
	defer resp.Body.Close()
	// 超时或代理自定义的中断状态（如 499）并不保证存储端没有完成写入。
	if resp.StatusCode >= 400 && resp.StatusCode < 500 && resp.StatusCode != http.StatusRequestTimeout && http.StatusText(resp.StatusCode) != "" {
		return fmt.Errorf("%w: HTTP %d", ErrMediaCopyRejected, resp.StatusCode)
	}
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("object storage copy returned HTTP %d", resp.StatusCode)
	}

	// S3 可能先返回 200，直到流式响应结束才报告错误。必须读取完整文档，不能只匹配 ETag。
	const maxResultBytes = 64 << 10
	data, err := io.ReadAll(io.LimitReader(resp.Body, maxResultBytes+1))
	if err != nil || len(data) > maxResultBytes {
		return errors.New("incomplete or oversized object storage copy response")
	}
	var result struct {
		XMLName xml.Name
		ETag    string
		Error   *struct{}
	}
	decoder := xml.NewDecoder(bytes.NewReader(data))
	if err := decoder.Decode(&result); err != nil || len(bytes.TrimSpace(data[decoder.InputOffset():])) != 0 {
		return errors.New("invalid object storage copy response")
	}
	if result.XMLName.Local == "Error" || (result.XMLName.Local == "CopyObjectResult" && result.Error != nil) {
		return ErrMediaCopyRejected
	}
	if result.XMLName.Local != "CopyObjectResult" || strings.Trim(result.ETag, " \t\r\n\"") == "" {
		return errors.New("object storage copy result missing ETag")
	}
	return nil
}

// BuildSignedMediaRelayObjectRequest 构造发往存储桶的签名 GET/HEAD 请求（支持 Range 等条件请求头透传）
func BuildSignedMediaRelayObjectRequest(
	ctx context.Context,
	cfg operation_setting.MediaRelaySetting,
	method string,
	objectKey string,
	clientHeaders map[string]string,
) (*http.Request, error) {
	normalized := cfg.Normalized()
	if !normalized.IsReady() {
		return nil, fmt.Errorf("media relay storage is not fully configured")
	}
	cleanMethod := strings.ToUpper(strings.TrimSpace(method))
	if cleanMethod != http.MethodHead {
		cleanMethod = http.MethodGet
	}
	cleanKey := strings.TrimLeft(strings.TrimSpace(objectKey), "/")
	if cleanKey == "" {
		return nil, fmt.Errorf("object key is required")
	}
	host, scheme, err := resolveBucketEndpoint(normalized)
	if err != nil {
		return nil, err
	}
	nowUTC := time.Now().UTC()
	var req *http.Request
	if normalized.Provider == operation_setting.MediaRelayProviderS3 {
		req, err = buildSignedS3V4ReadRequest(ctx, normalized, cleanMethod, host, scheme, cleanKey, nowUTC)
	} else {
		req, err = buildSignedAliyunOSSV1ReadRequest(ctx, normalized, cleanMethod, host, scheme, cleanKey, nowUTC)
	}
	if err != nil {
		return nil, err
	}
	for _, name := range []string{"Range", "If-Range", "If-None-Match", "If-Modified-Since"} {
		if val := strings.TrimSpace(clientHeaders[name]); val != "" && !strings.ContainsAny(val, "\r\n") {
			req.Header.Set(name, val)
		}
	}
	return req, nil
}

func HeadMediaRelayObject(ctx context.Context, cfg operation_setting.MediaRelaySetting, objectKey string) (bool, int64, string, error) {
	req, err := BuildSignedMediaRelayObjectRequest(ctx, cfg, http.MethodHead, objectKey, nil)
	if err != nil {
		return false, 0, "", err
	}
	client := &http.Client{Timeout: 15 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return false, 0, "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusNotFound {
		return false, 0, "", nil
	}
	if resp.StatusCode < http.StatusOK || resp.StatusCode >= http.StatusMultipleChoices {
		return false, 0, "", fmt.Errorf("object storage HEAD returned HTTP %d", resp.StatusCode)
	}
	return true, resp.ContentLength, strings.TrimSpace(resp.Header.Get("Content-Type")), nil
}

func DeleteMediaRelayObject(ctx context.Context, cfg operation_setting.MediaRelaySetting, objectKey string) error {
	normalized := cfg.Normalized()
	if !normalized.IsReady() {
		return nil
	}
	cleanKey := strings.TrimLeft(strings.TrimSpace(objectKey), "/")
	if cleanKey == "" {
		return nil
	}
	host, scheme, err := resolveBucketEndpoint(normalized)
	if err != nil {
		return err
	}
	nowUTC := time.Now().UTC()
	var req *http.Request
	if normalized.Provider == operation_setting.MediaRelayProviderS3 {
		req, err = buildSignedS3V4ReadRequest(ctx, normalized, http.MethodDelete, host, scheme, cleanKey, nowUTC)
	} else {
		req, err = buildSignedAliyunOSSV1ReadRequest(ctx, normalized, http.MethodDelete, host, scheme, cleanKey, nowUTC)
	}
	if err != nil {
		return err
	}
	client := &http.Client{Timeout: 15 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusNotFound || (resp.StatusCode >= http.StatusOK && resp.StatusCode < http.StatusMultipleChoices) {
		return nil
	}
	return fmt.Errorf("object storage DELETE returned HTTP %d", resp.StatusCode)
}

func buildSignedMediaPutRequest(ctx context.Context, cfg operation_setting.MediaRelaySetting, key, contentType string, body io.Reader, size int64, payloadSHA256Hex, copySource string) (*http.Request, error) {
	host, scheme, err := resolveBucketEndpoint(cfg)
	if err != nil {
		return nil, err
	}
	nowUTC := time.Now().UTC()
	if cfg.Provider == operation_setting.MediaRelayProviderS3 {
		return buildSignedS3V4PutRequest(ctx, cfg, host, scheme, key, contentType, body, size, payloadSHA256Hex, copySource, nowUTC)
	}
	return buildSignedAliyunOSSV1PutRequest(ctx, cfg, host, scheme, key, contentType, body, size, copySource, nowUTC)
}

func buildSignedAliyunOSSV1PutRequest(
	ctx context.Context,
	cfg operation_setting.MediaRelaySetting,
	host, scheme, objectKey, contentType string,
	body io.Reader,
	size int64,
	copySource string,
	nowUTC time.Time,
) (*http.Request, error) {
	targetURL := fmt.Sprintf("%s://%s/%s", scheme, host, encodeObjectPath(objectKey))
	req, err := http.NewRequestWithContext(ctx, http.MethodPut, targetURL, body)
	if err != nil {
		return nil, err
	}
	req.ContentLength = size
	dateHeader := nowUTC.Format(http.TimeFormat)
	canonicalResource := "/" + cfg.Bucket + "/" + strings.TrimLeft(objectKey, "/")
	canonicalHeaders := ""
	if copySource != "" {
		req.Header.Set("x-oss-copy-source", copySource)
		canonicalHeaders = "x-oss-copy-source:" + copySource + "\n"
	}
	stringToSign := "PUT\n\n" + contentType + "\n" + dateHeader + "\n" + canonicalHeaders + canonicalResource
	mac := hmac.New(sha1.New, []byte(cfg.AccessKeySecret))
	mac.Write([]byte(stringToSign))
	signature := base64.StdEncoding.EncodeToString(mac.Sum(nil))
	req.Header.Set("Date", dateHeader)
	req.Header.Set("Content-Type", contentType)
	req.Header.Set("Authorization", fmt.Sprintf("OSS %s:%s", cfg.AccessKeyId, signature))
	return req, nil
}

func buildSignedS3V4PutRequest(
	ctx context.Context,
	cfg operation_setting.MediaRelaySetting,
	host, scheme, objectKey, contentType string,
	body io.Reader,
	size int64,
	payloadSHA256Hex, copySource string,
	nowUTC time.Time,
) (*http.Request, error) {
	canonicalURI := "/" + encodeObjectPath(objectKey)
	if cfg.ForcePathStyle {
		canonicalURI = "/" + awsURIEncode(cfg.Bucket) + "/" + encodeObjectPath(objectKey)
	}
	targetURL := fmt.Sprintf("%s://%s%s", scheme, host, canonicalURI)
	req, err := http.NewRequestWithContext(ctx, http.MethodPut, targetURL, body)
	if err != nil {
		return nil, err
	}
	req.ContentLength = size
	payloadHash := strings.TrimSpace(payloadSHA256Hex)
	if payloadHash == "" {
		payloadHash = "UNSIGNED-PAYLOAD"
	}
	amzDate := nowUTC.Format("20060102T150405Z")
	dateStamp := nowUTC.Format("20060102")
	credentialScope := fmt.Sprintf("%s/%s/s3/aws4_request", dateStamp, cfg.Region)
	signedHeaders := "content-type;host;x-amz-content-sha256"
	canonicalHeaders := fmt.Sprintf("content-type:%s\nhost:%s\nx-amz-content-sha256:%s\n", contentType, host, payloadHash)
	if copySource != "" {
		req.Header.Set("x-amz-copy-source", copySource)
		signedHeaders += ";x-amz-copy-source"
		canonicalHeaders += "x-amz-copy-source:" + copySource + "\n"
	}
	signedHeaders += ";x-amz-date"
	canonicalHeaders += "x-amz-date:" + amzDate + "\n"
	canonicalRequest := strings.Join([]string{
		http.MethodPut,
		canonicalURI,
		"",
		canonicalHeaders,
		signedHeaders,
		payloadHash,
	}, "\n")
	stringToSign := strings.Join([]string{
		"AWS4-HMAC-SHA256",
		amzDate,
		credentialScope,
		sha256HexString(canonicalRequest),
	}, "\n")
	signingKey := deriveAWSV4SigningKey(cfg.AccessKeySecret, dateStamp, cfg.Region, "s3")
	signature := hex.EncodeToString(hmacSHA256Bytes(signingKey, stringToSign))
	req.Header.Set("Content-Type", contentType)
	req.Header.Set("x-amz-date", amzDate)
	req.Header.Set("x-amz-content-sha256", payloadHash)
	req.Header.Set("Authorization", fmt.Sprintf(
		"AWS4-HMAC-SHA256 Credential=%s/%s, SignedHeaders=%s, Signature=%s",
		cfg.AccessKeyId, credentialScope, signedHeaders, signature,
	))
	return req, nil
}

func buildSignedAliyunOSSV1ReadRequest(
	ctx context.Context,
	cfg operation_setting.MediaRelaySetting,
	method, host, scheme, objectKey string,
	nowUTC time.Time,
) (*http.Request, error) {
	targetURL := fmt.Sprintf("%s://%s/%s", scheme, host, encodeObjectPath(objectKey))
	req, err := http.NewRequestWithContext(ctx, method, targetURL, nil)
	if err != nil {
		return nil, err
	}
	dateHeader := nowUTC.Format(http.TimeFormat)
	canonicalResource := "/" + cfg.Bucket + "/" + strings.TrimLeft(objectKey, "/")
	stringToSign := method + "\n\n\n" + dateHeader + "\n" + canonicalResource
	mac := hmac.New(sha1.New, []byte(cfg.AccessKeySecret))
	mac.Write([]byte(stringToSign))
	signature := base64.StdEncoding.EncodeToString(mac.Sum(nil))
	req.Header.Set("Date", dateHeader)
	req.Header.Set("Authorization", fmt.Sprintf("OSS %s:%s", cfg.AccessKeyId, signature))
	return req, nil
}

func buildSignedS3V4ReadRequest(
	ctx context.Context,
	cfg operation_setting.MediaRelaySetting,
	method, host, scheme, objectKey string,
	nowUTC time.Time,
) (*http.Request, error) {
	canonicalURI := "/" + encodeObjectPath(objectKey)
	if cfg.ForcePathStyle {
		canonicalURI = "/" + awsURIEncode(cfg.Bucket) + "/" + encodeObjectPath(objectKey)
	}
	targetURL := fmt.Sprintf("%s://%s%s", scheme, host, canonicalURI)
	req, err := http.NewRequestWithContext(ctx, method, targetURL, nil)
	if err != nil {
		return nil, err
	}
	amzDate := nowUTC.Format("20060102T150405Z")
	dateStamp := nowUTC.Format("20060102")
	credentialScope := fmt.Sprintf("%s/%s/s3/aws4_request", dateStamp, cfg.Region)
	signedHeaders := "host;x-amz-content-sha256;x-amz-date"
	canonicalHeaders := fmt.Sprintf("host:%s\nx-amz-content-sha256:%s\nx-amz-date:%s\n", host, emptySHA256Hex, amzDate)
	canonicalRequest := strings.Join([]string{
		method,
		canonicalURI,
		"",
		canonicalHeaders,
		signedHeaders,
		emptySHA256Hex,
	}, "\n")
	stringToSign := strings.Join([]string{
		"AWS4-HMAC-SHA256",
		amzDate,
		credentialScope,
		sha256HexString(canonicalRequest),
	}, "\n")
	signingKey := deriveAWSV4SigningKey(cfg.AccessKeySecret, dateStamp, cfg.Region, "s3")
	signature := hex.EncodeToString(hmacSHA256Bytes(signingKey, stringToSign))
	req.Header.Set("x-amz-date", amzDate)
	req.Header.Set("x-amz-content-sha256", emptySHA256Hex)
	req.Header.Set("Authorization", fmt.Sprintf(
		"AWS4-HMAC-SHA256 Credential=%s/%s, SignedHeaders=%s, Signature=%s",
		cfg.AccessKeyId, credentialScope, signedHeaders, signature,
	))
	return req, nil
}
