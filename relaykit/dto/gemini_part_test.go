package dto

import (
	"encoding/json"
	"testing"

	kitutil "github.com/QuantumNous/new-api/relaykit/relayconvert/kitutil"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestGeminiPartImageMetadataRoundTrip(t *testing.T) {
	tests := []struct {
		name              string
		raw               string
		wantImageMetadata string
	}{
		{
			name:              "camelCase imageMetadata BASE_IMAGE",
			raw:               `{"inlineData":{"mimeType":"image/png","data":"AAAA"},"imageMetadata":{"referenceType":"BASE_IMAGE"}}`,
			wantImageMetadata: `{"referenceType":"BASE_IMAGE"}`,
		},
		{
			name:              "snake_case image_metadata MASK",
			raw:               `{"inline_data":{"mime_type":"image/png","data":"BBBB"},"image_metadata":{"referenceType":"MASK"}}`,
			wantImageMetadata: `{"referenceType":"MASK"}`,
		},
		{
			name:              "snake_case image_metadata reference_type canonicalized with extra field preserved",
			raw:               `{"inline_data":{"mime_type":"image/png","data":"BBBB"},"image_metadata":{"reference_type":"MASK","customFlag":true}}`,
			wantImageMetadata: `{"referenceType":"MASK","customFlag":true}`,
		},
		{
			name:              "null snake_case image_metadata does not clobber camelCase",
			raw:               `{"imageMetadata":{"referenceType":"BASE_IMAGE"},"image_metadata":null}`,
			wantImageMetadata: `{"referenceType":"BASE_IMAGE"}`,
		},
		{
			name:              "snake_case image_metadata takes precedence",
			raw:               `{"imageMetadata":{"referenceType":"BASE_IMAGE"},"image_metadata":{"referenceType":"MASK"}}`,
			wantImageMetadata: `{"referenceType":"MASK"}`,
		},
		{
			name: "omitted imageMetadata stays absent",
			raw:  `{"text":"hello"}`,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			var part GeminiPart
			require.NoError(t, kitutil.Unmarshal([]byte(tt.raw), &part))

			encoded, err := kitutil.Marshal(part)
			require.NoError(t, err)

			var out map[string]json.RawMessage
			require.NoError(t, kitutil.Unmarshal(encoded, &out))
			assert.NotContains(t, out, "image_metadata")

			if tt.wantImageMetadata == "" {
				assert.Empty(t, part.ImageMetadata)
				assert.NotContains(t, out, "imageMetadata")
				return
			}
			require.Contains(t, out, "imageMetadata")
			assert.JSONEq(t, tt.wantImageMetadata, string(part.ImageMetadata))
			assert.JSONEq(t, tt.wantImageMetadata, string(out["imageMetadata"]))
		})
	}
}

func TestGeminiPartFileDataSnakeAndCamelRoundTrip(t *testing.T) {
	tests := []struct {
		name     string
		raw      string
		wantMime string
		wantURI  string
	}{
		{
			name:     "camelCase fileData",
			raw:      `{"fileData":{"mimeType":"image/png","fileUri":"https://example.com/a.png"}}`,
			wantMime: "image/png",
			wantURI:  "https://example.com/a.png",
		},
		{
			name:     "snake_case file_data",
			raw:      `{"file_data":{"mime_type":"image/jpeg","file_uri":"gs://bucket/mask.jpg"}}`,
			wantMime: "image/jpeg",
			wantURI:  "gs://bucket/mask.jpg",
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			var part GeminiPart
			require.NoError(t, kitutil.Unmarshal([]byte(tt.raw), &part))
			require.NotNil(t, part.FileData)
			assert.Equal(t, tt.wantMime, part.FileData.MimeType)
			assert.Equal(t, tt.wantURI, part.FileData.FileUri)

			encoded, err := kitutil.Marshal(part)
			require.NoError(t, err)

			var out map[string]json.RawMessage
			require.NoError(t, kitutil.Unmarshal(encoded, &out))
			assert.NotContains(t, out, "file_data")
			require.Contains(t, out, "fileData")
			assert.JSONEq(t, `{"mimeType":"`+tt.wantMime+`","fileUri":"`+tt.wantURI+`"}`, string(out["fileData"]))
		})
	}
}
