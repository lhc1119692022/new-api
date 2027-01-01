package dto

import (
	"encoding/json"
	"maps"
	"net/http"
	"reflect"
	"slices"
	"strings"

	kitutil "github.com/QuantumNous/new-api/relaykit/relayconvert/kitutil"
	"github.com/QuantumNous/new-api/relaykit/types"
)

type GeminiChatRequest struct {
	Requests           []GeminiChatRequest        `json:"requests,omitempty"` // For batch requests
	Contents           []GeminiChatContent        `json:"contents"`
	SafetySettings     []GeminiChatSafetySettings `json:"safetySettings,omitempty"`
	GenerationConfig   GeminiChatGenerationConfig `json:"generationConfig"`
	Tools              json.RawMessage            `json:"tools,omitempty"`
	ToolConfig         *ToolConfig                `json:"toolConfig,omitempty"`
	SystemInstructions *GeminiChatContent         `json:"systemInstruction,omitempty"`
	CachedContent      string                     `json:"cachedContent,omitempty"`
	ContinuationToken  json.RawMessage            `json:"continuationToken,omitempty"`
	Extra              map[string]json.RawMessage `json:"-"`
}

// UnmarshalJSON allows GeminiChatRequest to accept both snake_case and camelCase fields.
func (r *GeminiChatRequest) UnmarshalJSON(data []byte) error {
	type Alias GeminiChatRequest
	aux := struct {
		Alias
		SafetySettingsSnake    []GeminiChatSafetySettings `json:"safety_settings,omitempty"`
		GenerationConfigSnake  json.RawMessage            `json:"generation_config,omitempty"`
		ToolConfigSnake        *ToolConfig                `json:"tool_config,omitempty"`
		SystemInstructionSnake *GeminiChatContent         `json:"system_instruction,omitempty"`
		CachedContentSnake     string                     `json:"cached_content,omitempty"`
		ContinuationTokenSnake json.RawMessage            `json:"continuation_token,omitempty"`
	}{
		Alias: Alias(*r),
	}

	if err := kitutil.Unmarshal(data, &aux); err != nil {
		return err
	}

	*r = GeminiChatRequest(aux.Alias)

	if len(aux.SafetySettingsSnake) > 0 {
		r.SafetySettings = aux.SafetySettingsSnake
	}
	if len(aux.GenerationConfigSnake) > 0 && kitutil.GetJsonType(aux.GenerationConfigSnake) != "null" {
		var genConfig GeminiChatGenerationConfig
		if err := kitutil.Unmarshal(aux.GenerationConfigSnake, &genConfig); err != nil {
			return err
		}
		r.GenerationConfig = genConfig
	}
	if aux.ToolConfigSnake != nil {
		r.ToolConfig = aux.ToolConfigSnake
	}
	if aux.SystemInstructionSnake != nil {
		r.SystemInstructions = aux.SystemInstructionSnake
	}
	if aux.CachedContentSnake != "" {
		r.CachedContent = aux.CachedContentSnake
	}
	if aux.ContinuationTokenSnake != nil {
		r.ContinuationToken = aux.ContinuationTokenSnake
	}

	extra, err := extractExtraJSONFields(data, reflect.TypeFor[GeminiChatRequest](),
		"safety_settings", "generation_config", "tool_config", "system_instruction", "cached_content", "continuation_token")
	if err != nil {
		return err
	}
	assignExtraJSONFields(&r.Extra, extra)
	return nil
}

func (r GeminiChatRequest) MarshalJSON() ([]byte, error) {
	type Alias GeminiChatRequest
	knownJSON, err := kitutil.Marshal(Alias(r))
	if err != nil || len(r.Extra) == 0 {
		return knownJSON, err
	}
	return mergeExtraJSONFields(knownJSON, r.Extra)
}

type ToolConfig struct {
	FunctionCallingConfig            *FunctionCallingConfig     `json:"functionCallingConfig,omitempty"`
	RetrievalConfig                  *RetrievalConfig           `json:"retrievalConfig,omitempty"`
	IncludeServerSideToolInvocations *bool                      `json:"includeServerSideToolInvocations,omitempty"`
	Extra                            map[string]json.RawMessage `json:"-"`
}

func (t *ToolConfig) UnmarshalJSON(data []byte) error {
	type Alias ToolConfig
	aux := struct {
		Alias
		FunctionCallingConfigSnake            *FunctionCallingConfig `json:"function_calling_config,omitempty"`
		RetrievalConfigSnake                  *RetrievalConfig       `json:"retrieval_config,omitempty"`
		IncludeServerSideToolInvocationsSnake *bool                  `json:"include_server_side_tool_invocations,omitempty"`
	}{
		Alias: Alias(*t),
	}
	if err := kitutil.Unmarshal(data, &aux); err != nil {
		return err
	}
	*t = ToolConfig(aux.Alias)
	if aux.FunctionCallingConfigSnake != nil {
		t.FunctionCallingConfig = aux.FunctionCallingConfigSnake
	}
	if aux.RetrievalConfigSnake != nil {
		t.RetrievalConfig = aux.RetrievalConfigSnake
	}
	if aux.IncludeServerSideToolInvocationsSnake != nil {
		t.IncludeServerSideToolInvocations = aux.IncludeServerSideToolInvocationsSnake
	}
	extra, err := extractExtraJSONFields(data, reflect.TypeFor[ToolConfig](),
		"function_calling_config", "retrieval_config", "include_server_side_tool_invocations")
	if err != nil {
		return err
	}
	assignExtraJSONFields(&t.Extra, extra)
	return nil
}

func (t ToolConfig) MarshalJSON() ([]byte, error) {
	type Alias ToolConfig
	knownJSON, err := kitutil.Marshal(Alias(t))
	if err != nil || len(t.Extra) == 0 {
		return knownJSON, err
	}
	return mergeExtraJSONFields(knownJSON, t.Extra)
}

type FunctionCallingConfig struct {
	Mode                        FunctionCallingConfigMode  `json:"mode,omitempty"`
	AllowedFunctionNames        []string                   `json:"allowedFunctionNames,omitempty"`
	StreamFunctionCallArguments *bool                      `json:"streamFunctionCallArguments,omitempty"`
	Extra                       map[string]json.RawMessage `json:"-"`
}

func (f *FunctionCallingConfig) UnmarshalJSON(data []byte) error {
	type Alias FunctionCallingConfig
	aux := struct {
		Alias
		AllowedFunctionNamesSnake        []string `json:"allowed_function_names,omitempty"`
		StreamFunctionCallArgumentsSnake *bool    `json:"stream_function_call_arguments,omitempty"`
	}{
		Alias: Alias(*f),
	}
	if err := kitutil.Unmarshal(data, &aux); err != nil {
		return err
	}
	*f = FunctionCallingConfig(aux.Alias)
	if len(aux.AllowedFunctionNamesSnake) > 0 {
		f.AllowedFunctionNames = aux.AllowedFunctionNamesSnake
	}
	if aux.StreamFunctionCallArgumentsSnake != nil {
		f.StreamFunctionCallArguments = aux.StreamFunctionCallArgumentsSnake
	}
	extra, err := extractExtraJSONFields(data, reflect.TypeFor[FunctionCallingConfig](),
		"allowed_function_names", "stream_function_call_arguments")
	if err != nil {
		return err
	}
	assignExtraJSONFields(&f.Extra, extra)
	return nil
}

func (f FunctionCallingConfig) MarshalJSON() ([]byte, error) {
	type Alias FunctionCallingConfig
	knownJSON, err := kitutil.Marshal(Alias(f))
	if err != nil || len(f.Extra) == 0 {
		return knownJSON, err
	}
	return mergeExtraJSONFields(knownJSON, f.Extra)
}
type FunctionCallingConfigMode string

type RetrievalConfig struct {
	LatLng       *LatLng                    `json:"latLng,omitempty"`
	LanguageCode string                     `json:"languageCode,omitempty"`
	Extra        map[string]json.RawMessage `json:"-"`
}

func (r *RetrievalConfig) UnmarshalJSON(data []byte) error {
	type Alias RetrievalConfig
	aux := struct {
		Alias
		LatLngSnake       *LatLng `json:"lat_lng,omitempty"`
		LanguageCodeSnake string  `json:"language_code,omitempty"`
	}{
		Alias: Alias(*r),
	}
	if err := kitutil.Unmarshal(data, &aux); err != nil {
		return err
	}
	*r = RetrievalConfig(aux.Alias)
	if aux.LatLngSnake != nil {
		r.LatLng = aux.LatLngSnake
	}
	if aux.LanguageCodeSnake != "" {
		r.LanguageCode = aux.LanguageCodeSnake
	}
	extra, err := extractExtraJSONFields(data, reflect.TypeFor[RetrievalConfig](),
		"lat_lng", "language_code")
	if err != nil {
		return err
	}
	assignExtraJSONFields(&r.Extra, extra)
	return nil
}

func (r RetrievalConfig) MarshalJSON() ([]byte, error) {
	type Alias RetrievalConfig
	knownJSON, err := kitutil.Marshal(Alias(r))
	if err != nil || len(r.Extra) == 0 {
		return knownJSON, err
	}
	return mergeExtraJSONFields(knownJSON, r.Extra)
}

type LatLng struct {
	Latitude  *float64 `json:"latitude,omitempty"`
	Longitude *float64 `json:"longitude,omitempty"`
}

func (r *GeminiChatRequest) GetTokenCountMeta() *types.TokenCountMeta {
	var files []*types.FileMeta = make([]*types.FileMeta, 0)

	var maxTokens int

	if r.GenerationConfig.MaxOutputTokens != nil && *r.GenerationConfig.MaxOutputTokens > 0 {
		maxTokens = int(*r.GenerationConfig.MaxOutputTokens)
	}

	var inputTexts []string
	if r.SystemInstructions != nil {
		for _, part := range r.SystemInstructions.Parts {
			if part.Text != "" {
				inputTexts = append(inputTexts, part.Text)
			}
		}
	}
	for _, content := range r.Contents {
		for _, part := range content.Parts {
			if part.Text != "" {
				inputTexts = append(inputTexts, part.Text)
			}
			// Function calls and responses replayed in agent loops are part of the prompt.
			if part.FunctionCall != nil {
				args, _ := kitutil.Marshal(part.FunctionCall.Arguments)
				inputTexts = append(inputTexts, part.FunctionCall.FunctionName, string(args))
			}
			mediaParts := []GeminiPart{part}
			if part.FunctionResponse != nil {
				inputTexts = append(inputTexts, part.FunctionResponse.Name)
				// Count tool output as the text the model reads, not JSON-escaped.
				for _, key := range slices.Sorted(maps.Keys(part.FunctionResponse.Response)) {
					if text, ok := part.FunctionResponse.Response[key].(string); ok {
						inputTexts = append(inputTexts, text)
						continue
					}
					value, _ := kitutil.Marshal(part.FunctionResponse.Response[key])
					inputTexts = append(inputTexts, string(value))
				}
				// Multimodal function responses carry media such as agent screenshots.
				var responseParts []GeminiPart
				if kitutil.Unmarshal(part.FunctionResponse.Parts, &responseParts) == nil {
					mediaParts = append(mediaParts, responseParts...)
				}
			}
			for _, media := range mediaParts {
				source := media.InlineData.ToFileSource()
				if source == nil {
					continue
				}
				mimeType := media.InlineData.MimeType
				var fileType types.FileType
				if strings.HasPrefix(mimeType, "image/") {
					fileType = types.FileTypeImage
				} else if strings.HasPrefix(mimeType, "audio/") {
					fileType = types.FileTypeAudio
				} else if strings.HasPrefix(mimeType, "video/") {
					fileType = types.FileTypeVideo
				} else {
					fileType = types.FileTypeFile
				}
				// Image cost depends on the media resolution; a part's own level
				// overrides the request-wide one.
				detail := string(r.GenerationConfig.MediaResolution)
				var partResolution struct {
					Level string `json:"level"`
				}
				if kitutil.Unmarshal(media.MediaResolution, &partResolution) == nil && partResolution.Level != "" {
					detail = partResolution.Level
				}
				files = append(files, &types.FileMeta{
					FileType: fileType,
					Source:   source,
					Detail:   detail,
				})
			}
		}
	}
	if len(r.Tools) > 0 {
		inputTexts = append(inputTexts, string(r.Tools))
	}

	inputText := strings.Join(inputTexts, "\n")
	return &types.TokenCountMeta{
		CombineText: inputText,
		Files:       files,
		MaxTokens:   maxTokens,
	}
}

func (r *GeminiChatRequest) IsStream(c *http.Request) bool {
	if c == nil {
		return false
	}
	if c.URL.Query().Get("alt") == "sse" {
		return true
	}
	// Native Gemini API uses URL action to indicate streaming:
	// /v1beta/models/{model}:streamGenerateContent
	if strings.Contains(c.URL.Path, "streamGenerateContent") {
		return true
	}
	return false
}

func (r *GeminiChatRequest) SetModelName(modelName string) {
	// GeminiChatRequest does not have a model field, so this method does nothing.
}

func (r *GeminiChatRequest) GetTools() []GeminiChatTool {
	var tools []GeminiChatTool
	if strings.HasPrefix(string(r.Tools), "[") {
		// is array
		if err := kitutil.Unmarshal(r.Tools, &tools); err != nil {
			kitutil.LogError("error_unmarshalling_tools: " + err.Error())
			return nil
		}
	} else if strings.HasPrefix(string(r.Tools), "{") {
		// is object
		singleTool := GeminiChatTool{}
		if err := kitutil.Unmarshal(r.Tools, &singleTool); err != nil {
			kitutil.LogError("error_unmarshalling_single_tool: " + err.Error())
			return nil
		}
		tools = []GeminiChatTool{singleTool}
	}
	return tools
}

func (r *GeminiChatRequest) SetTools(tools []GeminiChatTool) {
	if len(tools) == 0 {
		r.Tools = json.RawMessage("[]")
		return
	}

	// Marshal the tools to JSON
	data, err := kitutil.Marshal(tools)
	if err != nil {
		kitutil.LogError("error_marshalling_tools: " + err.Error())
		return
	}
	r.Tools = data
}

type GeminiThinkingConfig struct {
	IncludeThoughts *bool `json:"includeThoughts,omitempty"`
	ThinkingBudget  *int  `json:"thinkingBudget,omitempty"`
	// TODO Conflict with thinkingbudget.
	ThinkingLevel string `json:"thinkingLevel,omitempty"`
	Extra         map[string]json.RawMessage `json:"-"`
}

// UnmarshalJSON allows GeminiThinkingConfig to accept both snake_case and camelCase fields.
func (c *GeminiThinkingConfig) UnmarshalJSON(data []byte) error {
	type Alias GeminiThinkingConfig
	aux := struct {
		Alias
		IncludeThoughtsSnake *bool  `json:"include_thoughts,omitempty"`
		ThinkingBudgetSnake  *int   `json:"thinking_budget,omitempty"`
		ThinkingLevelSnake   string `json:"thinking_level,omitempty"`
	}{
		Alias: Alias(*c),
	}

	if err := kitutil.Unmarshal(data, &aux); err != nil {
		return err
	}

	*c = GeminiThinkingConfig(aux.Alias)

	if aux.IncludeThoughtsSnake != nil {
		c.IncludeThoughts = aux.IncludeThoughtsSnake
	}

	if aux.ThinkingBudgetSnake != nil {
		c.ThinkingBudget = aux.ThinkingBudgetSnake
	}

	if aux.ThinkingLevelSnake != "" {
		c.ThinkingLevel = aux.ThinkingLevelSnake
	}

	extra, err := extractExtraJSONFields(data, reflect.TypeFor[GeminiThinkingConfig](),
		"include_thoughts", "thinking_budget", "thinking_level")
	if err != nil {
		return err
	}
	assignExtraJSONFields(&c.Extra, extra)
	return nil
}

func (c GeminiThinkingConfig) MarshalJSON() ([]byte, error) {
	type Alias GeminiThinkingConfig
	knownJSON, err := kitutil.Marshal(Alias(c))
	if err != nil || len(c.Extra) == 0 {
		return knownJSON, err
	}
	return mergeExtraJSONFields(knownJSON, c.Extra)
}

func (c *GeminiThinkingConfig) SetThinkingBudget(budget int) {
	c.ThinkingBudget = &budget
}

type GeminiInlineData struct {
	MimeType string                     `json:"mimeType"`
	Data     string                     `json:"data"`
	Extra    map[string]json.RawMessage `json:"-"`
}

func (d *GeminiInlineData) ToFileSource() types.FileSource {
	if d == nil || d.Data == "" {
		return nil
	}
	return types.NewFileSourceFromData(d.Data, d.MimeType)
}

// UnmarshalJSON custom unmarshaler for GeminiInlineData to support snake_case and camelCase for MimeType
func (g *GeminiInlineData) UnmarshalJSON(data []byte) error {
	type Alias GeminiInlineData // Use type alias to avoid recursion
	var aux struct {
		Alias
		MimeTypeSnake string `json:"mime_type"`
	}

	if err := kitutil.Unmarshal(data, &aux); err != nil {
		return err
	}

	*g = GeminiInlineData(aux.Alias) // Copy other fields if any in future

	// Prioritize snake_case if present
	if aux.MimeTypeSnake != "" {
		g.MimeType = aux.MimeTypeSnake
	} else if aux.MimeType != "" { // Fallback to camelCase from Alias
		g.MimeType = aux.MimeType
	}
	// g.Data would be populated by aux.Alias.Data
	extra, err := extractExtraJSONFields(data, reflect.TypeFor[GeminiInlineData](), "mime_type")
	if err != nil {
		return err
	}
	assignExtraJSONFields(&g.Extra, extra)
	return nil
}

func (g GeminiInlineData) MarshalJSON() ([]byte, error) {
	type Alias GeminiInlineData
	knownJSON, err := kitutil.Marshal(Alias(g))
	if err != nil || len(g.Extra) == 0 {
		return knownJSON, err
	}
	return mergeExtraJSONFields(knownJSON, g.Extra)
}

type FunctionCall struct {
	// ID is optional in the Gemini protocol and identifies the matching function response.
	ID           string                     `json:"id,omitempty"`
	FunctionName string                     `json:"name"`
	Arguments    any                        `json:"args"`
	PartialArgs  []GeminiPartialArg         `json:"partialArgs,omitempty"`
	WillContinue *bool                      `json:"willContinue,omitempty"`
	Extra        map[string]json.RawMessage `json:"-"`
}

func (f *FunctionCall) UnmarshalJSON(data []byte) error {
	type Alias FunctionCall
	aux := struct {
		Alias
		PartialArgsSnake  []GeminiPartialArg `json:"partial_args,omitempty"`
		WillContinueSnake *bool              `json:"will_continue,omitempty"`
	}{
		Alias: Alias(*f),
	}
	if err := kitutil.Unmarshal(data, &aux); err != nil {
		return err
	}
	*f = FunctionCall(aux.Alias)
	if len(aux.PartialArgsSnake) > 0 {
		f.PartialArgs = aux.PartialArgsSnake
	}
	if aux.WillContinueSnake != nil {
		f.WillContinue = aux.WillContinueSnake
	}
	extra, err := extractExtraJSONFields(data, reflect.TypeFor[FunctionCall](), "partial_args", "will_continue")
	if err != nil {
		return err
	}
	assignExtraJSONFields(&f.Extra, extra)
	return nil
}

func (f FunctionCall) MarshalJSON() ([]byte, error) {
	type Alias FunctionCall
	knownJSON, err := kitutil.Marshal(Alias(f))
	if err != nil || len(f.Extra) == 0 {
		return knownJSON, err
	}
	return mergeExtraJSONFields(knownJSON, f.Extra)
}

type GeminiPartialArg struct {
	JSONPath     string          `json:"jsonPath"`
	NumberValue  *float64        `json:"numberValue,omitempty"`
	StringValue  *string         `json:"stringValue,omitempty"`
	BoolValue    *bool           `json:"boolValue,omitempty"`
	NullValue    json.RawMessage `json:"nullValue,omitempty"`
	WillContinue *bool           `json:"willContinue,omitempty"`
}

type GeminiFunctionResponse struct {
	Name         string                     `json:"name"`
	Response     map[string]any             `json:"response"`
	WillContinue json.RawMessage            `json:"willContinue,omitempty"`
	Scheduling   json.RawMessage            `json:"scheduling,omitempty"`
	Parts        json.RawMessage            `json:"parts,omitempty"`
	ID           json.RawMessage            `json:"id,omitempty"`
	Extra        map[string]json.RawMessage `json:"-"`
}

func (f *GeminiFunctionResponse) UnmarshalJSON(data []byte) error {
	type Alias GeminiFunctionResponse
	aux := struct {
		Alias
		WillContinueSnake json.RawMessage `json:"will_continue,omitempty"`
	}{
		Alias: Alias(*f),
	}
	if err := kitutil.Unmarshal(data, &aux); err != nil {
		return err
	}
	*f = GeminiFunctionResponse(aux.Alias)
	if len(aux.WillContinueSnake) > 0 {
		f.WillContinue = aux.WillContinueSnake
	}
	extra, err := extractExtraJSONFields(data, reflect.TypeFor[GeminiFunctionResponse](), "will_continue")
	if err != nil {
		return err
	}
	assignExtraJSONFields(&f.Extra, extra)
	return nil
}

func (f GeminiFunctionResponse) MarshalJSON() ([]byte, error) {
	type Alias GeminiFunctionResponse
	knownJSON, err := kitutil.Marshal(Alias(f))
	if err != nil || len(f.Extra) == 0 {
		return knownJSON, err
	}
	return mergeExtraJSONFields(knownJSON, f.Extra)
}

type GeminiPartExecutableCode struct {
	Language string `json:"language,omitempty"`
	Code     string `json:"code,omitempty"`
}

type GeminiPartCodeExecutionResult struct {
	Outcome string `json:"outcome,omitempty"`
	Output  string `json:"output,omitempty"`
}

type GeminiFileData struct {
	MimeType string                     `json:"mimeType,omitempty"`
	FileUri  string                     `json:"fileUri,omitempty"`
	Extra    map[string]json.RawMessage `json:"-"`
}

// UnmarshalJSON accepts both snake_case and camelCase fields for GeminiFileData.
func (g *GeminiFileData) UnmarshalJSON(data []byte) error {
	type Alias GeminiFileData
	var aux struct {
		Alias
		MimeTypeSnake string `json:"mime_type,omitempty"`
		FileUriSnake  string `json:"file_uri,omitempty"`
	}

	if err := kitutil.Unmarshal(data, &aux); err != nil {
		return err
	}

	*g = GeminiFileData(aux.Alias)

	if aux.MimeTypeSnake != "" {
		g.MimeType = aux.MimeTypeSnake
	}
	if aux.FileUriSnake != "" {
		g.FileUri = aux.FileUriSnake
	}

	extra, err := extractExtraJSONFields(data, reflect.TypeFor[GeminiFileData](), "mime_type", "file_uri")
	if err != nil {
		return err
	}
	assignExtraJSONFields(&g.Extra, extra)
	return nil
}

func (g GeminiFileData) MarshalJSON() ([]byte, error) {
	type Alias GeminiFileData
	knownJSON, err := kitutil.Marshal(Alias(g))
	if err != nil || len(g.Extra) == 0 {
		return knownJSON, err
	}
	return mergeExtraJSONFields(knownJSON, g.Extra)
}

func isNonNullRawJSON(raw json.RawMessage) bool {
	return len(raw) > 0 && kitutil.GetJsonType(raw) != "null"
}

func canonicalizeJSONObjectKeys(raw json.RawMessage, aliases map[string]string, nested map[string]func(json.RawMessage) json.RawMessage) json.RawMessage {
	if !isNonNullRawJSON(raw) || kitutil.GetJsonType(raw) != "object" {
		return raw
	}
	var obj map[string]json.RawMessage
	if err := kitutil.Unmarshal(raw, &obj); err != nil || len(obj) == 0 {
		return raw
	}
	changed := false
	for snake, camel := range aliases {
		val, ok := obj[snake]
		if !ok {
			continue
		}
		delete(obj, snake)
		changed = true
		if isNonNullRawJSON(val) {
			obj[camel] = val
		} else if _, hasCamel := obj[camel]; !hasCamel {
			obj[camel] = val
		}
	}
	for key, fn := range nested {
		val, ok := obj[key]
		if !ok || !isNonNullRawJSON(val) {
			continue
		}
		next := fn(val)
		if string(next) != string(val) {
			obj[key] = next
			changed = true
		}
	}
	if !changed {
		return raw
	}
	encoded, err := kitutil.Marshal(obj)
	if err != nil {
		return raw
	}
	return encoded
}

func canonicalizeGeminiImageMetadata(raw json.RawMessage) json.RawMessage {
	return canonicalizeJSONObjectKeys(raw, map[string]string{
		"reference_type": "referenceType",
	}, nil)
}

func canonicalizeGeminiImageOutputOptions(raw json.RawMessage) json.RawMessage {
	return canonicalizeJSONObjectKeys(raw, map[string]string{
		"mime_type":           "mimeType",
		"compression_quality": "compressionQuality",
	}, nil)
}

func canonicalizeGeminiImageConfig(raw json.RawMessage) json.RawMessage {
	return canonicalizeJSONObjectKeys(raw, map[string]string{
		"aspect_ratio":               "aspectRatio",
		"image_size":                 "imageSize",
		"person_generation":          "personGeneration",
		"output_mime_type":           "outputMimeType",
		"output_compression_quality": "outputCompressionQuality",
		"image_output_options":       "imageOutputOptions",
	}, map[string]func(json.RawMessage) json.RawMessage{
		"imageOutputOptions": canonicalizeGeminiImageOutputOptions,
	})
}

func canonicalizeGeminiResponseFormatImage(raw json.RawMessage) json.RawMessage {
	return canonicalizeJSONObjectKeys(raw, map[string]string{
		"mime_type":  "mimeType",
		"image_size": "imageSize",
	}, nil)
}

func canonicalizeGeminiResponseFormat(raw json.RawMessage) json.RawMessage {
	return canonicalizeJSONObjectKeys(raw, map[string]string{
		"mime_type":  "mimeType",
		"image_size": "imageSize",
	}, map[string]func(json.RawMessage) json.RawMessage{
		"image": canonicalizeGeminiResponseFormatImage,
	})
}

type GeminiPart struct {
	Text             string                  `json:"text,omitempty"`
	Thought          bool                    `json:"thought,omitempty"`
	InlineData       *GeminiInlineData       `json:"inlineData,omitempty"`
	FunctionCall     *FunctionCall           `json:"functionCall,omitempty"`
	ThoughtSignature json.RawMessage         `json:"thoughtSignature,omitempty"`
	FunctionResponse *GeminiFunctionResponse `json:"functionResponse,omitempty"`
	// Optional. Media resolution for the input media.
	MediaResolution     json.RawMessage                `json:"mediaResolution,omitempty"`
	MediaProcessing     json.RawMessage                `json:"mediaProcessing,omitempty"`
	VideoMetadata       json.RawMessage                `json:"videoMetadata,omitempty"`
	ImageMetadata       json.RawMessage                `json:"imageMetadata,omitempty"`
	FileData            *GeminiFileData                `json:"fileData,omitempty"`
	ExecutableCode      *GeminiPartExecutableCode      `json:"executableCode,omitempty"`
	CodeExecutionResult *GeminiPartCodeExecutionResult `json:"codeExecutionResult,omitempty"`
	Extra               map[string]json.RawMessage     `json:"-"`
}

// UnmarshalJSON accepts snake_case aliases for inline data, file data, media processing, and image metadata.
func (p *GeminiPart) UnmarshalJSON(data []byte) error {
	// Alias to avoid recursion during unmarshalling
	type Alias GeminiPart
	aux := struct {
		Alias
		InlineDataSnake      *GeminiInlineData `json:"inline_data,omitempty"`
		ThoughtSignatureSnake json.RawMessage  `json:"thought_signature,omitempty"`
		MediaResolutionSnake json.RawMessage   `json:"media_resolution,omitempty"`
		MediaProcessingSnake json.RawMessage   `json:"media_processing,omitempty"`
		ImageMetadataSnake   json.RawMessage   `json:"image_metadata,omitempty"`
		FileDataSnake        *GeminiFileData   `json:"file_data,omitempty"`
	}{
		Alias: Alias(*p),
	}

	if err := kitutil.Unmarshal(data, &aux); err != nil {
		return err
	}

	// Assign fields from alias
	*p = GeminiPart(aux.Alias)

	// Prioritize snake_case for InlineData if present
	if aux.InlineDataSnake != nil {
		p.InlineData = aux.InlineDataSnake
	} else if aux.InlineData != nil { // Fallback to camelCase from Alias
		p.InlineData = aux.InlineData
	}
	if len(aux.ThoughtSignatureSnake) > 0 {
		p.ThoughtSignature = aux.ThoughtSignatureSnake
	}
	if len(aux.MediaResolutionSnake) > 0 {
		p.MediaResolution = aux.MediaResolutionSnake
	}
	if isNonNullRawJSON(aux.MediaProcessingSnake) {
		p.MediaProcessing = aux.MediaProcessingSnake
	}
	if isNonNullRawJSON(aux.ImageMetadataSnake) {
		p.ImageMetadata = aux.ImageMetadataSnake
	}
	if isNonNullRawJSON(p.ImageMetadata) {
		p.ImageMetadata = canonicalizeGeminiImageMetadata(p.ImageMetadata)
	}
	if aux.FileDataSnake != nil {
		p.FileData = aux.FileDataSnake
	}
	// Other fields like Text, FunctionCall etc. are already populated via aux.Alias

	extra, err := extractExtraJSONFields(data, reflect.TypeFor[GeminiPart](),
		"inline_data", "thought_signature", "media_resolution", "media_processing", "image_metadata", "file_data")
	if err != nil {
		return err
	}
	assignExtraJSONFields(&p.Extra, extra)
	return nil
}

func (p GeminiPart) MarshalJSON() ([]byte, error) {
	type Alias GeminiPart
	knownJSON, err := kitutil.Marshal(Alias(p))
	if err != nil || len(p.Extra) == 0 {
		return knownJSON, err
	}
	return mergeExtraJSONFields(knownJSON, p.Extra)
}

type GeminiChatContent struct {
	Role  string                     `json:"role,omitempty"`
	Parts []GeminiPart               `json:"parts"`
	Extra map[string]json.RawMessage `json:"-"`
}

func (c *GeminiChatContent) UnmarshalJSON(data []byte) error {
	type Alias GeminiChatContent
	if err := kitutil.Unmarshal(data, (*Alias)(c)); err != nil {
		return err
	}
	extra, err := extractExtraJSONFields(data, reflect.TypeFor[GeminiChatContent]())
	if err != nil {
		return err
	}
	assignExtraJSONFields(&c.Extra, extra)
	return nil
}

func (c GeminiChatContent) MarshalJSON() ([]byte, error) {
	type Alias GeminiChatContent
	knownJSON, err := kitutil.Marshal(Alias(c))
	if err != nil || len(c.Extra) == 0 {
		return knownJSON, err
	}
	return mergeExtraJSONFields(knownJSON, c.Extra)
}

type GeminiChatSafetySettings struct {
	Category  string                     `json:"category"`
	Threshold string                     `json:"threshold"`
	Extra     map[string]json.RawMessage `json:"-"`
}

func (s *GeminiChatSafetySettings) UnmarshalJSON(data []byte) error {
	type Alias GeminiChatSafetySettings
	if err := kitutil.Unmarshal(data, (*Alias)(s)); err != nil {
		return err
	}
	extra, err := extractExtraJSONFields(data, reflect.TypeFor[GeminiChatSafetySettings]())
	if err != nil {
		return err
	}
	assignExtraJSONFields(&s.Extra, extra)
	return nil
}

func (s GeminiChatSafetySettings) MarshalJSON() ([]byte, error) {
	type Alias GeminiChatSafetySettings
	knownJSON, err := kitutil.Marshal(Alias(s))
	if err != nil || len(s.Extra) == 0 {
		return knownJSON, err
	}
	return mergeExtraJSONFields(knownJSON, s.Extra)
}

type GeminiChatTool struct {
	GoogleSearch          any             `json:"googleSearch,omitempty"`
	GoogleSearchRetrieval any             `json:"googleSearchRetrieval,omitempty"`
	GoogleMaps            json.RawMessage `json:"googleMaps,omitempty"`
	EnterpriseWebSearch   json.RawMessage `json:"enterpriseWebSearch,omitempty"`
	CodeExecution         any             `json:"codeExecution,omitempty"`
	FunctionDeclarations  any             `json:"functionDeclarations,omitempty"`
	URLContext            any             `json:"urlContext,omitempty"`
	FileSearch            json.RawMessage `json:"fileSearch,omitempty"`
	ComputerUse           json.RawMessage `json:"computerUse,omitempty"`
	Retrieval             json.RawMessage `json:"retrieval,omitempty"`
}

type GeminiChatGenerationConfig struct {
	Temperature                *float64              `json:"temperature,omitempty"`
	TopP                       *float64              `json:"topP,omitempty"`
	TopK                       *float64              `json:"topK,omitempty"`
	MaxOutputTokens            *uint                 `json:"maxOutputTokens,omitempty"`
	CandidateCount             *int                  `json:"candidateCount,omitempty"`
	StopSequences              []string              `json:"stopSequences,omitempty"`
	ResponseMimeType           string                `json:"responseMimeType,omitempty"`
	ResponseSchema             any                   `json:"responseSchema,omitempty"`
	ResponseJsonSchema         json.RawMessage       `json:"responseJsonSchema,omitempty"`
	ResponseFormat             json.RawMessage       `json:"responseFormat,omitempty"`
	PresencePenalty            *float32              `json:"presencePenalty,omitempty"`
	FrequencyPenalty           *float32              `json:"frequencyPenalty,omitempty"`
	ResponseLogprobs           *bool                 `json:"responseLogprobs,omitempty"`
	Logprobs                   *int32                `json:"logprobs,omitempty"`
	EnableEnhancedCivicAnswers *bool                 `json:"enableEnhancedCivicAnswers,omitempty"`
	MediaResolution            MediaResolution       `json:"mediaResolution,omitempty"`
	MediaProcessing            json.RawMessage       `json:"mediaProcessing,omitempty"`
	Seed                       *int64                `json:"seed,omitempty"`
	ResponseModalities         []string              `json:"responseModalities,omitempty"`
	ThinkingConfig             *GeminiThinkingConfig `json:"thinkingConfig,omitempty"`
	SpeechConfig               json.RawMessage       `json:"speechConfig,omitempty"` // RawMessage to allow flexible speech config
	ImageConfig                json.RawMessage       `json:"imageConfig,omitempty"`  // RawMessage to allow flexible image config
	Extra                      map[string]json.RawMessage `json:"-"`
}

// UnmarshalJSON allows GeminiChatGenerationConfig to accept both snake_case and camelCase fields.
func (c *GeminiChatGenerationConfig) UnmarshalJSON(data []byte) error {
	type Alias GeminiChatGenerationConfig
	aux := struct {
		Alias
		TopPSnake                       *float64              `json:"top_p,omitempty"`
		TopKSnake                       *float64              `json:"top_k,omitempty"`
		MaxOutputTokensSnake            *uint                 `json:"max_output_tokens,omitempty"`
		CandidateCountSnake             *int                  `json:"candidate_count,omitempty"`
		StopSequencesSnake              []string              `json:"stop_sequences,omitempty"`
		ResponseMimeTypeSnake           string                `json:"response_mime_type,omitempty"`
		ResponseSchemaSnake             any                   `json:"response_schema,omitempty"`
		ResponseJsonSchemaSnake         json.RawMessage       `json:"response_json_schema,omitempty"`
		ResponseFormatSnake             json.RawMessage       `json:"response_format,omitempty"`
		PresencePenaltySnake            *float32              `json:"presence_penalty,omitempty"`
		FrequencyPenaltySnake           *float32              `json:"frequency_penalty,omitempty"`
		ResponseLogprobsSnake           *bool                 `json:"response_logprobs,omitempty"`
		EnableEnhancedCivicAnswersSnake *bool                 `json:"enable_enhanced_civic_answers,omitempty"`
		MediaResolutionSnake            MediaResolution       `json:"media_resolution,omitempty"`
		MediaProcessingSnake            json.RawMessage       `json:"media_processing,omitempty"`
		ResponseModalitiesSnake         []string              `json:"response_modalities,omitempty"`
		ThinkingConfigSnake             *GeminiThinkingConfig `json:"thinking_config,omitempty"`
		SpeechConfigSnake               json.RawMessage       `json:"speech_config,omitempty"`
		ImageConfigSnake                json.RawMessage       `json:"image_config,omitempty"`
	}{
		Alias: Alias(*c),
	}

	if err := kitutil.Unmarshal(data, &aux); err != nil {
		return err
	}

	*c = GeminiChatGenerationConfig(aux.Alias)

	// Prioritize snake_case if present
	if aux.TopPSnake != nil {
		c.TopP = aux.TopPSnake
	}
	if aux.TopKSnake != nil {
		c.TopK = aux.TopKSnake
	}
	if aux.MaxOutputTokensSnake != nil {
		c.MaxOutputTokens = aux.MaxOutputTokensSnake
	}
	if aux.CandidateCountSnake != nil {
		c.CandidateCount = aux.CandidateCountSnake
	}
	if len(aux.StopSequencesSnake) > 0 {
		c.StopSequences = aux.StopSequencesSnake
	}
	if aux.ResponseMimeTypeSnake != "" {
		c.ResponseMimeType = aux.ResponseMimeTypeSnake
	}
	if aux.ResponseSchemaSnake != nil {
		c.ResponseSchema = aux.ResponseSchemaSnake
	}
	if isNonNullRawJSON(aux.ResponseJsonSchemaSnake) {
		c.ResponseJsonSchema = aux.ResponseJsonSchemaSnake
	}
	if isNonNullRawJSON(aux.ResponseFormatSnake) {
		c.ResponseFormat = aux.ResponseFormatSnake
	}
	if isNonNullRawJSON(c.ResponseFormat) {
		c.ResponseFormat = canonicalizeGeminiResponseFormat(c.ResponseFormat)
	}
	if aux.PresencePenaltySnake != nil {
		c.PresencePenalty = aux.PresencePenaltySnake
	}
	if aux.FrequencyPenaltySnake != nil {
		c.FrequencyPenalty = aux.FrequencyPenaltySnake
	}
	if aux.ResponseLogprobsSnake != nil {
		c.ResponseLogprobs = aux.ResponseLogprobsSnake
	}
	if aux.EnableEnhancedCivicAnswersSnake != nil {
		c.EnableEnhancedCivicAnswers = aux.EnableEnhancedCivicAnswersSnake
	}
	if aux.MediaResolutionSnake != "" {
		c.MediaResolution = aux.MediaResolutionSnake
	}
	if isNonNullRawJSON(aux.MediaProcessingSnake) {
		c.MediaProcessing = aux.MediaProcessingSnake
	}
	if len(aux.ResponseModalitiesSnake) > 0 {
		c.ResponseModalities = aux.ResponseModalitiesSnake
	}
	if aux.ThinkingConfigSnake != nil {
		c.ThinkingConfig = aux.ThinkingConfigSnake
	}
	if isNonNullRawJSON(aux.SpeechConfigSnake) {
		c.SpeechConfig = aux.SpeechConfigSnake
	}
	if isNonNullRawJSON(aux.ImageConfigSnake) {
		c.ImageConfig = aux.ImageConfigSnake
	}
	if isNonNullRawJSON(c.ImageConfig) {
		c.ImageConfig = canonicalizeGeminiImageConfig(c.ImageConfig)
	}

	extra, err := extractExtraJSONFields(data, reflect.TypeFor[GeminiChatGenerationConfig](),
		"top_p", "top_k", "max_output_tokens", "candidate_count", "stop_sequences",
		"response_mime_type", "response_schema", "response_json_schema", "response_format",
		"presence_penalty", "frequency_penalty", "response_logprobs", "enable_enhanced_civic_answers",
		"media_resolution", "media_processing", "response_modalities", "thinking_config",
		"speech_config", "image_config")
	if err != nil {
		return err
	}
	assignExtraJSONFields(&c.Extra, extra)
	return nil
}

func (c GeminiChatGenerationConfig) MarshalJSON() ([]byte, error) {
	type Alias GeminiChatGenerationConfig
	knownJSON, err := kitutil.Marshal(Alias(c))
	if err != nil || len(c.Extra) == 0 {
		return knownJSON, err
	}
	return mergeExtraJSONFields(knownJSON, c.Extra)
}

type MediaResolution string

type GeminiChatCandidate struct {
	Content           GeminiChatContent        `json:"content"`
	FinishReason      *string                  `json:"finishReason"`
	ContinuationToken json.RawMessage          `json:"continuationToken,omitempty"`
	Index             int64                    `json:"index"`
	SafetyRatings     []GeminiChatSafetyRating `json:"safetyRatings"`
	GroundingMetadata *GeminiGroundingMetadata `json:"groundingMetadata,omitempty"`
}

type GeminiGroundingMetadata struct {
	WebSearchQueries             []string        `json:"webSearchQueries,omitempty"`
	ImageSearchQueries           []string        `json:"imageSearchQueries,omitempty"`
	RetrievalQueries             []string        `json:"retrievalQueries,omitempty"`
	GroundingChunks              json.RawMessage `json:"groundingChunks,omitempty"`
	GroundingSupports            json.RawMessage `json:"groundingSupports,omitempty"`
	SearchEntryPoint             json.RawMessage `json:"searchEntryPoint,omitempty"`
	RetrievalMetadata            json.RawMessage `json:"retrievalMetadata,omitempty"`
	SourceFlaggingUris           json.RawMessage `json:"sourceFlaggingUris,omitempty"`
	GoogleMapsWidgetContextToken string          `json:"googleMapsWidgetContextToken,omitempty"`
}

type GeminiChatSafetyRating struct {
	Category    string `json:"category"`
	Probability string `json:"probability"`
}

type GeminiChatPromptFeedback struct {
	SafetyRatings []GeminiChatSafetyRating `json:"safetyRatings"`
	BlockReason   *string                  `json:"blockReason,omitempty"`
}

type GeminiChatResponse struct {
	Candidates       []GeminiChatCandidate     `json:"candidates"`
	PromptFeedback   *GeminiChatPromptFeedback `json:"promptFeedback,omitempty"`
	UsageMetadata    GeminiUsageMetadata       `json:"usageMetadata"`
	HasUsageMetadata bool                      `json:"-"`
}

// UnmarshalJSON records whether Gemini returned usageMetadata while preserving
// the historical wire shape that always marshals the usageMetadata field.
//
// IMPORTANT: aux shadows GeminiChatResponse. Any field added to
// GeminiChatResponse must also be added to aux (and copied below), otherwise it
// is silently dropped during unmarshal.
func (r *GeminiChatResponse) UnmarshalJSON(data []byte) error {
	var aux struct {
		Candidates     []GeminiChatCandidate     `json:"candidates"`
		PromptFeedback *GeminiChatPromptFeedback `json:"promptFeedback,omitempty"`
		UsageMetadata  *GeminiUsageMetadata      `json:"usageMetadata"`
	}
	if err := kitutil.Unmarshal(data, &aux); err != nil {
		return err
	}
	r.Candidates = aux.Candidates
	r.PromptFeedback = aux.PromptFeedback
	r.HasUsageMetadata = aux.UsageMetadata != nil
	if aux.UsageMetadata != nil {
		r.UsageMetadata = *aux.UsageMetadata
	} else {
		r.UsageMetadata = GeminiUsageMetadata{}
	}
	return nil
}

func (r *GeminiChatResponse) GetUsageMetadata() *GeminiUsageMetadata {
	if r == nil {
		return nil
	}
	if r.HasUsageMetadata || HasGeminiUsageMetadataTokens(&r.UsageMetadata) {
		return &r.UsageMetadata
	}
	return nil
}

func (m *GeminiUsageMetadata) UnmarshalJSON(data []byte) error {
	type fields GeminiUsageMetadata
	if err := kitutil.Unmarshal(data, (*fields)(m)); err != nil {
		return err
	}
	m.CacheReadZeroReported = m.CachedContentTokenCount == 0 && len(kitutil.ObjectMember(data, "cachedContentTokenCount")) != 0
	return nil
}

type GeminiUsageMetadata struct {
	CacheReadZeroReported      bool                        `json:"-"`
	PromptTokenCount           int                         `json:"promptTokenCount"`
	ToolUsePromptTokenCount    int                         `json:"toolUsePromptTokenCount"`
	CandidatesTokenCount       int                         `json:"candidatesTokenCount"`
	TotalTokenCount            int                         `json:"totalTokenCount"`
	ThoughtsTokenCount         int                         `json:"thoughtsTokenCount"`
	CachedContentTokenCount    int                         `json:"cachedContentTokenCount"`
	PromptTokensDetails        []GeminiPromptTokensDetails `json:"promptTokensDetails"`
	ToolUsePromptTokensDetails []GeminiPromptTokensDetails `json:"toolUsePromptTokensDetails"`
	CandidatesTokensDetails    []GeminiPromptTokensDetails `json:"candidatesTokensDetails"`
	BillingUsage               *BillingUsage               `json:"billing_usage,omitempty"`
}

type GeminiPromptTokensDetails struct {
	Modality   string `json:"modality"`
	TokenCount int    `json:"tokenCount"`
}

// Imagen related structs
type GeminiImageRequest struct {
	Instances  []GeminiImageInstance      `json:"instances"`
	Parameters GeminiImageParameters      `json:"parameters"`
	Extra      map[string]json.RawMessage `json:"-"`
}

func (r *GeminiImageRequest) UnmarshalJSON(data []byte) error {
	type Alias GeminiImageRequest
	if err := kitutil.Unmarshal(data, (*Alias)(r)); err != nil {
		return err
	}
	extra, err := extractExtraJSONFields(data, reflect.TypeFor[GeminiImageRequest]())
	if err != nil {
		return err
	}
	assignExtraJSONFields(&r.Extra, extra)
	return nil
}

func (r GeminiImageRequest) MarshalJSON() ([]byte, error) {
	type Alias GeminiImageRequest
	knownJSON, err := kitutil.Marshal(Alias(r))
	if err != nil || len(r.Extra) == 0 {
		return knownJSON, err
	}
	return mergeExtraJSONFields(knownJSON, r.Extra)
}

type GeminiImageInstance struct {
	Prompt string                     `json:"prompt"`
	Extra  map[string]json.RawMessage `json:"-"`
}

func (i *GeminiImageInstance) UnmarshalJSON(data []byte) error {
	type Alias GeminiImageInstance
	if err := kitutil.Unmarshal(data, (*Alias)(i)); err != nil {
		return err
	}
	extra, err := extractExtraJSONFields(data, reflect.TypeFor[GeminiImageInstance]())
	if err != nil {
		return err
	}
	assignExtraJSONFields(&i.Extra, extra)
	return nil
}

func (i GeminiImageInstance) MarshalJSON() ([]byte, error) {
	type Alias GeminiImageInstance
	knownJSON, err := kitutil.Marshal(Alias(i))
	if err != nil || len(i.Extra) == 0 {
		return knownJSON, err
	}
	return mergeExtraJSONFields(knownJSON, i.Extra)
}

type GeminiImageParameters struct {
	SampleCount      int                        `json:"sampleCount,omitempty"`
	AspectRatio      string                     `json:"aspectRatio,omitempty"`
	PersonGeneration string                     `json:"personGeneration,omitempty"`
	ImageSize        string                     `json:"imageSize,omitempty"`
	Extra            map[string]json.RawMessage `json:"-"`
}

func (p *GeminiImageParameters) UnmarshalJSON(data []byte) error {
	type Alias GeminiImageParameters
	if err := kitutil.Unmarshal(data, (*Alias)(p)); err != nil {
		return err
	}
	extra, err := extractExtraJSONFields(data, reflect.TypeFor[GeminiImageParameters]())
	if err != nil {
		return err
	}
	assignExtraJSONFields(&p.Extra, extra)
	return nil
}

func (p GeminiImageParameters) MarshalJSON() ([]byte, error) {
	type Alias GeminiImageParameters
	knownJSON, err := kitutil.Marshal(Alias(p))
	if err != nil || len(p.Extra) == 0 {
		return knownJSON, err
	}
	return mergeExtraJSONFields(knownJSON, p.Extra)
}

type GeminiImageResponse struct {
	Predictions []GeminiImagePrediction `json:"predictions"`
}

type GeminiImagePrediction struct {
	MimeType           string `json:"mimeType"`
	BytesBase64Encoded string `json:"bytesBase64Encoded"`
	RaiFilteredReason  string `json:"raiFilteredReason,omitempty"`
	SafetyAttributes   any    `json:"safetyAttributes,omitempty"`
}

// Embedding related structs
type GeminiEmbeddingRequest struct {
	Model                string                     `json:"model,omitempty"`
	Content              GeminiChatContent          `json:"content"`
	TaskType             string                     `json:"taskType,omitempty"`
	Title                string                     `json:"title,omitempty"`
	OutputDimensionality int                        `json:"outputDimensionality,omitempty"`
	Extra                map[string]json.RawMessage `json:"-"`
}

func (r *GeminiEmbeddingRequest) UnmarshalJSON(data []byte) error {
	type Alias GeminiEmbeddingRequest
	aux := struct {
		Alias
		TaskTypeSnake             string `json:"task_type,omitempty"`
		OutputDimensionalitySnake int    `json:"output_dimensionality,omitempty"`
	}{
		Alias: Alias(*r),
	}
	if err := kitutil.Unmarshal(data, &aux); err != nil {
		return err
	}
	*r = GeminiEmbeddingRequest(aux.Alias)
	if aux.TaskTypeSnake != "" {
		r.TaskType = aux.TaskTypeSnake
	}
	if aux.OutputDimensionalitySnake != 0 {
		r.OutputDimensionality = aux.OutputDimensionalitySnake
	}
	extra, err := extractExtraJSONFields(data, reflect.TypeFor[GeminiEmbeddingRequest](), "task_type", "output_dimensionality")
	if err != nil {
		return err
	}
	assignExtraJSONFields(&r.Extra, extra)
	return nil
}

func (r GeminiEmbeddingRequest) MarshalJSON() ([]byte, error) {
	type Alias GeminiEmbeddingRequest
	knownJSON, err := kitutil.Marshal(Alias(r))
	if err != nil || len(r.Extra) == 0 {
		return knownJSON, err
	}
	return mergeExtraJSONFields(knownJSON, r.Extra)
}

func (r *GeminiEmbeddingRequest) IsStream(c *http.Request) bool {
	// Gemini embedding requests are not streamed
	return false
}

func (r *GeminiEmbeddingRequest) GetTokenCountMeta() *types.TokenCountMeta {
	var inputTexts []string
	for _, part := range r.Content.Parts {
		if part.Text != "" {
			inputTexts = append(inputTexts, part.Text)
		}
	}
	inputText := strings.Join(inputTexts, "\n")
	return &types.TokenCountMeta{
		CombineText: inputText,
	}
}

func (r *GeminiEmbeddingRequest) SetModelName(modelName string) {
	if modelName != "" {
		r.Model = modelName
	}
}

type GeminiBatchEmbeddingRequest struct {
	Requests []*GeminiEmbeddingRequest  `json:"requests"`
	Extra    map[string]json.RawMessage `json:"-"`
}

func (r *GeminiBatchEmbeddingRequest) UnmarshalJSON(data []byte) error {
	type Alias GeminiBatchEmbeddingRequest
	if err := kitutil.Unmarshal(data, (*Alias)(r)); err != nil {
		return err
	}
	extra, err := extractExtraJSONFields(data, reflect.TypeFor[GeminiBatchEmbeddingRequest]())
	if err != nil {
		return err
	}
	assignExtraJSONFields(&r.Extra, extra)
	return nil
}

func (r GeminiBatchEmbeddingRequest) MarshalJSON() ([]byte, error) {
	type Alias GeminiBatchEmbeddingRequest
	knownJSON, err := kitutil.Marshal(Alias(r))
	if err != nil || len(r.Extra) == 0 {
		return knownJSON, err
	}
	return mergeExtraJSONFields(knownJSON, r.Extra)
}

func (r *GeminiBatchEmbeddingRequest) IsStream(c *http.Request) bool {
	// Gemini batch embedding requests are not streamed
	return false
}

func (r *GeminiBatchEmbeddingRequest) GetTokenCountMeta() *types.TokenCountMeta {
	var inputTexts []string
	for _, request := range r.Requests {
		meta := request.GetTokenCountMeta()
		if meta != nil && meta.CombineText != "" {
			inputTexts = append(inputTexts, meta.CombineText)
		}
	}
	inputText := strings.Join(inputTexts, "\n")
	return &types.TokenCountMeta{
		CombineText: inputText,
	}
}

func (r *GeminiBatchEmbeddingRequest) SetModelName(modelName string) {
	if modelName != "" {
		for _, req := range r.Requests {
			req.SetModelName(modelName)
		}
	}
}

type GeminiEmbeddingResponse struct {
	Embedding     ContentEmbedding              `json:"embedding"`
	UsageMetadata *GeminiEmbeddingUsageMetadata `json:"usageMetadata,omitempty"`
}

type GeminiBatchEmbeddingResponse struct {
	Embeddings    []*ContentEmbedding           `json:"embeddings"`
	UsageMetadata *GeminiEmbeddingUsageMetadata `json:"usageMetadata,omitempty"`
}

type GeminiEmbeddingUsageMetadata struct {
	PromptTokenCount   int                         `json:"promptTokenCount"`
	PromptTokenDetails []GeminiPromptTokensDetails `json:"promptTokenDetails,omitempty"`
}

func (m *GeminiEmbeddingUsageMetadata) GeminiUsageMetadata() *GeminiUsageMetadata {
	if m == nil || m.PromptTokenCount <= 0 {
		return nil
	}
	return &GeminiUsageMetadata{
		PromptTokenCount:    m.PromptTokenCount,
		TotalTokenCount:     m.PromptTokenCount,
		PromptTokensDetails: m.PromptTokenDetails,
	}
}

type ContentEmbedding struct {
	Values []float64 `json:"values"`
}
