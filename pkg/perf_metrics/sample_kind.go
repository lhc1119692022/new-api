package perfmetrics

import (
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	relayconstant "github.com/QuantumNous/new-api/relay/constant"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
)

// Output modality, not input attachments or the model's catalog tags,
// distinguishes a media generation from a text request on a shared endpoint.
func relaySampleKind(info *relaycommon.RelayInfo) string {
	if info.TaskRelayInfo != nil {
		if kind := taskActionKind(info.Action); kind != "" {
			return kind
		}
	}
	var modalities []string
	switch req := info.Request.(type) {
	case *dto.GeminiChatRequest:
		if req != nil {
			modalities = req.GenerationConfig.ResponseModalities
		}
	case *dto.GeneralOpenAIRequest:
		if req != nil && len(req.Modalities) > 0 {
			_ = common.Unmarshal(req.Modalities, &modalities)
		}
	}
	for _, modality := range modalities {
		switch kind := strings.ToLower(modality); kind {
		case ModelKindAudio, ModelKindImage, ModelKindVideo:
			return kind
		}
	}
	if info.ImageRequestCount > 0 {
		return ModelKindImage
	}
	if info.ResponsesUsageInfo != nil {
		if image := info.BuiltInTools[dto.BuildInToolImageGeneration]; image != nil && image.CallCount > 0 {
			return ModelKindImage
		}
	}
	if kind := requestModeKind(info.RelayMode, info.RequestURLPath); kind != "" {
		return kind
	}
	switch info.RelayFormat {
	case types.RelayFormatOpenAIImage, types.RelayFormatMjProxy:
		return ModelKindImage
	case types.RelayFormatOpenAIAudio, types.RelayFormatOpenAIRealtime:
		return ModelKindAudio
	case types.RelayFormatOpenAI, types.RelayFormatClaude, types.RelayFormatOpenAIResponses, types.RelayFormatOpenAIResponsesCompaction, types.RelayFormatGemini:
		return ModelKindText
	case types.RelayFormatEmbedding, types.RelayFormatRerank:
		return ModelKindOther
	}
	return ""
}

func requestModeKind(mode int, path string) string {
	path, _, _ = strings.Cut(path, "?")
	if mode == relayconstant.RelayModeUnknown {
		mode = relayconstant.Path2RelayMode(path)
	}
	switch mode {
	case relayconstant.RelayModeImagesGenerations, relayconstant.RelayModeImagesEdits:
		return ModelKindImage
	case relayconstant.RelayModeAudioSpeech, relayconstant.RelayModeRealtime:
		return ModelKindAudio
	case relayconstant.RelayModeAudioTranscription, relayconstant.RelayModeAudioTranslation:
		return ModelKindTranscription
	case relayconstant.RelayModeMidjourneyVideo, relayconstant.RelayModeVideoSubmit:
		return ModelKindVideo
	case relayconstant.RelayModeChatCompletions, relayconstant.RelayModeCompletions, relayconstant.RelayModeResponses, relayconstant.RelayModeResponsesCompact, relayconstant.RelayModeGemini:
		return ModelKindText
	case relayconstant.RelayModeEmbeddings, relayconstant.RelayModeModerations, relayconstant.RelayModeRerank:
		return ModelKindOther
	}
	switch {
	case strings.HasPrefix(path, "/v1/videos"), strings.HasPrefix(path, "/v1/video/"):
		return ModelKindVideo
	case strings.HasPrefix(path, "/suno/"), strings.HasPrefix(path, "/v1/audio/"):
		return ModelKindAudio
	}
	return ""
}

func taskActionKind(action string) string {
	switch constant.NormalizeTaskAction(action) {
	case constant.TaskActionImageGeneration, constant.TaskActionImageEdit:
		return ModelKindImage
	case constant.TaskActionTextToVideo, constant.TaskActionImageToVideo, constant.TaskActionFirstTailToVideo, constant.TaskActionReferenceToVideo, constant.TaskActionRemix:
		return ModelKindVideo
	}
	return ""
}

func terminalSampleKind(task *model.Task) string {
	switch task.Platform {
	case constant.TaskPlatformOpenAIImage:
		return ModelKindImage
	case constant.TaskPlatformSuno:
		return ModelKindAudio
	}
	if kind := taskActionKind(task.Action); kind != "" {
		return kind
	}
	if execution := task.PrivateData.Execution; execution != nil {
		return requestModeKind(relayconstant.RelayModeUnknown, execution.RequestPath)
	}
	return ""
}
