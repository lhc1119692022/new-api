import { useTranslation } from 'react-i18next'

import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { REQUEST_PLUGIN_EFFORT_LABELS } from '@/features/task-plugins/lib/request-plugins'
import { cn } from '@/lib/utils'

import { MAX_INDEPENDENT_IMAGES } from '../constants'
import {
  formatPixelDisplay,
  imageBatchTier,
  isExperimentalPixelSize,
  resolveSizeFromSpec,
  resolveTierRatioFromPixelSize,
  validateImagePixelSize,
  type GeminiImageTask,
  type GeminiResponseModalitiesMode,
  type GeminiThinkingLevel,
  type ImageAspectRatio,
  type ImageBackgroundMode,
  type ImageComplexity,
  type ImageDeliveryMode,
  type ImageInputFidelity,
  type ImageModelProfile,
  type ImageOutputFormat,
  type ImageQuality,
  type ImageStudioParams,
  type ImageStyleMode,
} from '../lib/image-model-params'

const creationCounts = Array.from(
  { length: MAX_INDEPENDENT_IMAGES },
  (_, index) => index + 1
)

interface ImageParameterControlsProps {
  profile: ImageModelProfile
  params: ImageStudioParams
  referenceCount: number
  creationCount?: number
  useGeminiNative?: boolean
  preferredDeliveryMode?: ImageDeliveryMode
  disabled?: boolean
  onChange: (patch: Partial<ImageStudioParams>) => void
}

function getBackgroundLabelKey(mode: ImageBackgroundMode): string {
  if (mode === 'transparent') return 'Transparent (RGBA)'
  if (mode === 'opaque') return 'Opaque (RGB)'
  return 'Auto'
}

function getGeminiImageTaskLabelKey(task: GeminiImageTask): string {
  if (task === 'upscale') return 'Direct upscale'
  if (task === 'svg_layering') return 'Layered SVG'
  return 'Standard'
}

function formatSupportsTransparency(fmt: ImageOutputFormat): boolean {
  return fmt === 'png' || fmt === 'webp'
}

function getDeliveryModeLabelKey(mode: Exclude<ImageDeliveryMode, ''>): string {
  if (mode === 'async') return 'Async task'
  if (mode === 'sync') return 'Standard sync'
  return 'Stream keepalive'
}

export function ImageParameterControls(props: ImageParameterControlsProps) {
  const { t } = useTranslation()
  const isGeminiNative =
    props.useGeminiNative ??
    props.profile.useGeminiNative ??
    props.profile.isGeminiImage
  const layerMode =
    props.profile.supportsLayerDecomposition && props.params.layerDecomposition
  const showGeminiImageTaskControl =
    props.profile.geminiImageTaskOptions.length > 0 && isGeminiNative
  const activeGeminiTask: GeminiImageTask =
    showGeminiImageTaskControl &&
    props.profile.geminiImageTaskOptions.includes(props.params.geminiImageTask)
      ? props.params.geminiImageTask
      : props.profile.defaultGeminiImageTask
  const geminiUpscaleMode =
    showGeminiImageTaskControl && activeGeminiTask === 'upscale'
  const geminiSvgMode =
    showGeminiImageTaskControl && activeGeminiTask === 'svg_layering'
  const baseSizeSpec = props.profile.sizeSpec
  const batchTier = imageBatchTier(baseSizeSpec, props.params)
  const sizeSpec =
    batchTier === undefined
      ? baseSizeSpec
      : {
          ...baseSizeSpec,
          tierAsSize: true,
          aspectRatios: [],
          resolutionTiers: baseSizeSpec.resolutionTiers.filter(
            (value) =>
              (baseSizeSpec.outputLimits?.[value] ?? 0) >=
              props.params.imageCount
          ),
        }
  const activeTier = batchTier ?? props.params.sizeTier
  const isDiscreteSize = sizeSpec.strategy === 'discrete_presets'
  const isTierAndRatio = sizeSpec.strategy === 'tier_and_ratio'
  const hasSizeControls =
    layerMode ||
    (isDiscreteSize && sizeSpec.sizePresets.length > 0) ||
    sizeSpec.resolutionTiers.length > 0 ||
    sizeSpec.aspectRatios.length > 0 ||
    sizeSpec.supportsCustomPixels
  const isAutoTier =
    !layerMode &&
    !isDiscreteSize &&
    props.params.sizeMode === 'tier' &&
    activeTier === 'auto'
  const resolvedTierPixels =
    batchTier ??
    resolveSizeFromSpec(
      sizeSpec,
      props.params.sizeTier,
      props.params.aspectRatio
    )
  const pixelValidation =
    !layerMode &&
    !isDiscreteSize &&
    sizeSpec.supportsCustomPixels &&
    props.params.sizeMode === 'pixels'
      ? validateImagePixelSize(props.params.pixelSize, props.profile)
      : null
  const activeDisplaySize =
    !layerMode && !isDiscreteSize && props.params.sizeMode === 'tier'
      ? resolvedTierPixels
      : props.params.pixelSize
  const showExperimentalSizeHint =
    !layerMode &&
    (!pixelValidation || pixelValidation.valid) &&
    isExperimentalPixelSize(activeDisplaySize, props.profile)
  const maxSequentialImages = Math.max(1, 15 - props.referenceCount)
  const isSvgFormat = props.params.outputFormat === 'svg'
  const isGifFormat = props.params.outputFormat === 'gif'
  const effectiveImageCount = props.creationCount ?? props.params.imageCount
  const countPresets = [
    ...new Set([1, 2, 4, ...props.profile.imageCountPresets]),
  ].sort((a, b) => a - b)
  const showCompressionControl =
    props.profile.supportsOutputCompression &&
    (props.params.outputFormat === 'jpeg' ||
      props.params.outputFormat === 'webp')
  const showGifControls = props.profile.supportsGifOptions && isGifFormat
  const showDeliveryModeControl =
    !isGeminiNative &&
    !layerMode &&
    !isGifFormat &&
    !isSvgFormat &&
    props.profile.supportsAsync !== false &&
    props.profile.protocol !== 'moss-image'
  let activeDeliveryMode: Exclude<ImageDeliveryMode, ''> = 'sync'
  if (props.params.asyncTask) {
    activeDeliveryMode = 'async'
  } else if (props.profile.supportsStream && props.params.stream) {
    activeDeliveryMode = 'stream'
  }
  const recommendedDeliveryMode =
    props.preferredDeliveryMode === 'stream' ||
    props.preferredDeliveryMode === 'sync' ||
    props.preferredDeliveryMode === 'async'
      ? props.preferredDeliveryMode
      : null
  const showWebSearchControl =
    props.profile.supportsWebSearch &&
    !layerMode &&
    !geminiUpscaleMode &&
    !geminiSvgMode &&
    (!props.profile.isGeminiImage || isGeminiNative)
  const showImageSearchControl =
    props.profile.supportsImageSearch &&
    isGeminiNative &&
    !geminiUpscaleMode &&
    !geminiSvgMode
  const showGeminiModalitiesControl =
    props.profile.supportsGeminiResponseModalities && isGeminiNative
  const showThinkingLevelControl =
    props.profile.thinkingLevelOptions.length > 0 &&
    (isGeminiNative || props.profile.compatibleThinking) &&
    !geminiUpscaleMode
  const showIncludeThoughtsControl =
    props.profile.supportsIncludeThoughts && isGeminiNative
  const transparentFormat = props.profile.outputFormats.find(
    formatSupportsTransparency
  )
  const nonTransparentBackground =
    props.profile.defaultBackground === 'transparent'
      ? props.profile.backgroundOptions.find((mode) => mode !== 'transparent')
      : props.profile.defaultBackground
  const showBackgroundControl =
    props.profile.backgroundOptions.length > 0 &&
    !layerMode &&
    !geminiUpscaleMode &&
    !geminiSvgMode
  const showOutputFormatControl =
    props.profile.outputFormats.length > 0 &&
    !geminiSvgMode &&
    (!props.profile.isGeminiImage ||
      isGeminiNative ||
      props.profile.useGeminiNative === false)

  const handleGeminiImageTaskChange = (task: GeminiImageTask) => {
    const patch: Partial<ImageStudioParams> = {
      geminiImageTask: task,
      imageCount: 1,
    }
    if (task === 'upscale') {
      const upscaleTiers =
        props.profile.upscaleResolutionTiers.length > 0
          ? props.profile.upscaleResolutionTiers
          : ['2K', '4K', '8K']
      if (!upscaleTiers.includes(props.params.sizeTier)) {
        patch.sizeTier = upscaleTiers[0]
      }
    } else if (
      task === 'generate' &&
      props.params.background === 'transparent' &&
      props.profile.outputFormats.length > 0 &&
      !formatSupportsTransparency(props.params.outputFormat)
    ) {
      if (transparentFormat) patch.outputFormat = transparentFormat
    }
    props.onChange(patch)
  }

  const handleSizeModeSwitch = (nextMode: 'tier' | 'pixels') => {
    if (nextMode === props.params.sizeMode) return
    if (nextMode === 'pixels') {
      const seedPixels =
        resolvedTierPixels === 'auto' ||
        isTierAndRatio ||
        (sizeSpec.tierAsSize && !resolvedTierPixels.includes('x'))
          ? props.profile.defaultPixelSize
          : resolvedTierPixels
      props.onChange({
        sizeMode: 'pixels',
        pixelSize: seedPixels,
      })
      return
    }
    const matched = resolveTierRatioFromPixelSize(
      props.params.pixelSize,
      sizeSpec
    )
    props.onChange({
      sizeMode: 'tier',
      ...(matched
        ? { sizeTier: matched.sizeTier, aspectRatio: matched.aspectRatio }
        : {}),
    })
  }

  const handleOutputFormatChange = (fmt: ImageOutputFormat) => {
    const patch: Partial<ImageStudioParams> = { outputFormat: fmt }
    if (
      !formatSupportsTransparency(fmt) &&
      props.params.background === 'transparent'
    ) {
      patch.background = nonTransparentBackground
    }
    if (fmt === 'svg') {
      patch.imageCount = 1
      patch.stream = false
      patch.asyncTask = false
    } else if (fmt === 'gif') {
      patch.stream = false
      patch.asyncTask = false
    }
    props.onChange(patch)
  }

  const handleBackgroundChange = (background: ImageBackgroundMode) => {
    if (
      background === 'transparent' &&
      props.profile.outputFormats.length > 0 &&
      !formatSupportsTransparency(props.params.outputFormat)
    ) {
      if (transparentFormat) {
        props.onChange({ background, outputFormat: transparentFormat })
      }
      return
    }
    props.onChange({ background })
  }

  let pixelErrorMessage: string | null = null
  if (pixelValidation && !pixelValidation.valid) {
    if (pixelValidation.reason === 'format') {
      pixelErrorMessage = t(
        'Enter dimensions in WIDTHxHEIGHT format (e.g. 2048x2048).'
      )
    } else if (pixelValidation.reason === 'multiple') {
      pixelErrorMessage = t(
        'Width and height must both be multiples of {{multiple}} px.',
        { multiple: props.profile.pixelRange?.edgeMultiple ?? 16 }
      )
    } else if (pixelValidation.reason === 'maxEdge') {
      pixelErrorMessage = t('Each edge must not exceed {{maxEdge}} px.', {
        maxEdge: props.profile.pixelRange?.maxEdge ?? 3840,
      })
    } else if (pixelValidation.reason === 'pixels') {
      pixelErrorMessage = t(
        'Total pixels are outside the supported range for this model.'
      )
    } else if (props.profile.pixelRange?.maxRatio === 3) {
      pixelErrorMessage = t('Aspect ratio must stay between 1:3 and 3:1.')
    } else if (props.profile.pixelRange?.maxRatio === 16) {
      pixelErrorMessage = t('Aspect ratio must stay between 1:16 and 16:1.')
    } else {
      const limit = props.profile.pixelRange?.maxRatio
      pixelErrorMessage = `${t('Aspect ratio')}: 1:${limit} – ${limit}:1`
    }
  }

  const renderSizeSelector = () => {
    if (layerMode) {
      return (
        <>
          <div className='pg-seg-row'>
            {props.profile.layerResolutionTiers.map((tier) => (
              <button
                key={tier}
                type='button'
                disabled={props.disabled}
                aria-pressed={props.params.layerSizeTier === tier}
                onClick={() => props.onChange({ layerSizeTier: tier })}
                className={cn(
                  'pg-seg-btn',
                  props.params.layerSizeTier === tier && 'is-active'
                )}
              >
                {tier}
              </button>
            ))}
          </div>
          <span className='pg-field-hint'>
            {t('Output aspect ratio follows the input image.')}
          </span>
        </>
      )
    }
    if (geminiUpscaleMode) {
      const upscaleTiers =
        props.profile.upscaleResolutionTiers.length > 0
          ? props.profile.upscaleResolutionTiers
          : ['2K', '4K', '8K']
      const activeUpscaleTier = upscaleTiers.includes(props.params.sizeTier)
        ? props.params.sizeTier
        : upscaleTiers[0]
      return (
        <>
          <div
            className='pg-seg-row'
            role='group'
            aria-label={t('Resolution tier')}
          >
            {upscaleTiers.map((tier) => (
              <button
                key={tier}
                type='button'
                disabled={props.disabled}
                aria-pressed={activeUpscaleTier === tier}
                onClick={() => props.onChange({ sizeTier: tier })}
                className={cn(
                  'pg-seg-btn',
                  activeUpscaleTier === tier && 'is-active'
                )}
              >
                {tier}
              </button>
            ))}
          </div>
          <span className='pg-field-hint'>
            {t(
              'Preserves input aspect ratio using 1–14 reference images without a prompt. 8K requires a 2K or larger input.'
            )}
          </span>
          {activeUpscaleTier === '8K' && (
            <span className='pg-field-hint'>
              {t(
                '8K high-resolution output takes longer to process and bills at the 8K rate when configured.'
              )}
            </span>
          )}
        </>
      )
    }
    if (isDiscreteSize) {
      return (
        <>
          <div className='pg-seg-row' role='group' aria-label={t('Image size')}>
            {sizeSpec.sizePresets.map((preset) => (
              <button
                key={preset.value}
                type='button'
                disabled={props.disabled}
                onClick={() =>
                  props.onChange({
                    sizeMode: 'pixels',
                    pixelSize: preset.value,
                  })
                }
                className={cn(
                  'pg-seg-btn',
                  props.params.pixelSize === preset.value && 'is-active'
                )}
              >
                <span>
                  {preset.value === 'auto'
                    ? 'auto'
                    : formatPixelDisplay(preset.value)}
                </span>
                {preset.ratioLabel && (
                  <span className='pg-seg-sub'>{preset.ratioLabel}</span>
                )}
              </button>
            ))}
          </div>
          {props.params.pixelSize === 'auto' && (
            <span className='pg-field-hint'>
              {t('Model automatically selects the best size and aspect ratio.')}
            </span>
          )}
        </>
      )
    }
    if (props.params.sizeMode === 'tier') {
      let resolvedSizeBadgeText = resolvedTierPixels
        ? `${formatPixelDisplay(resolvedTierPixels)} px`
        : t('Not supported')
      const showTierAndRatio =
        isTierAndRatio || (isGeminiNative && !resolvedTierPixels)
      if (showTierAndRatio) {
        const ratioDisplay =
          props.params.aspectRatio === 'auto'
            ? t('Auto')
            : props.params.aspectRatio
        resolvedSizeBadgeText = props.params.sizeTier
          ? `${props.params.sizeTier} · ${ratioDisplay}`
          : ratioDisplay
      } else if (sizeSpec.tierAsSize && resolvedTierPixels === activeTier) {
        resolvedSizeBadgeText = resolvedTierPixels
      } else if (resolvedTierPixels === 'auto') {
        resolvedSizeBadgeText = `${props.params.sizeTier} · ${t('Auto')}`
      }
      return (
        <>
          {sizeSpec.resolutionTiers.length > 1 && (
            <div
              className='pg-seg-row'
              role='group'
              aria-label={t('Resolution tier')}
            >
              {sizeSpec.resolutionTiers.map((tier) => (
                <button
                  key={tier}
                  type='button'
                  disabled={props.disabled}
                  aria-pressed={activeTier === tier}
                  onClick={() => props.onChange({ sizeTier: tier })}
                  className={cn(
                    'pg-seg-btn',
                    activeTier === tier && 'is-active'
                  )}
                >
                  {tier}
                </button>
              ))}
            </div>
          )}

          {isAutoTier ? (
            <span className='pg-field-hint'>
              {t('Model automatically selects the best size and aspect ratio.')}
            </span>
          ) : (
            <div className='pg-size-combo-row'>
              <Select
                value={props.params.aspectRatio}
                disabled={props.disabled || sizeSpec.aspectRatios.length === 0}
                onValueChange={(value) => {
                  if (value) {
                    props.onChange({ aspectRatio: value as ImageAspectRatio })
                  }
                }}
              >
                <SelectTrigger
                  aria-label={t('Aspect ratio')}
                  className='pg-ratio-select'
                >
                  <SelectValue>
                    <span className='pg-ratio-trigger-val'>
                      <span className='pg-ratio-trigger-label'>
                        {t('Aspect ratio')}
                      </span>
                      <span className='tabular-nums'>
                        {props.params.aspectRatio === 'auto'
                          ? t('Auto')
                          : props.params.aspectRatio}
                      </span>
                    </span>
                  </SelectValue>
                </SelectTrigger>
                <SelectContent align='start' alignItemWithTrigger={false}>
                  {sizeSpec.aspectRatios.map((ratio) => {
                    const ratioLabel = ratio === 'auto' ? t('Auto') : ratio
                    let ratioSubtext = ''
                    if (ratio === 'auto') {
                      ratioSubtext = t('Automatic')
                    } else if (!isTierAndRatio) {
                      const ratioPixels = resolveSizeFromSpec(
                        sizeSpec,
                        props.params.sizeTier,
                        ratio
                      )
                      ratioSubtext = formatPixelDisplay(ratioPixels)
                    }
                    return (
                      <SelectItem
                        key={ratio}
                        value={ratio}
                        aria-label={ratioLabel}
                      >
                        <span className='pg-ratio-option'>
                          <span className='pg-ratio-option-code tabular-nums'>
                            {ratioLabel}
                          </span>
                          {ratioSubtext && (
                            <span className='pg-ratio-option-px tabular-nums'>
                              {ratioSubtext}
                            </span>
                          )}
                        </span>
                      </SelectItem>
                    )
                  })}
                </SelectContent>
              </Select>

              <span
                className='pg-resolved-size-badge tabular-nums'
                data-testid='pg-resolved-pixel-size'
                title={
                  showTierAndRatio ||
                  (sizeSpec.tierAsSize && resolvedTierPixels === activeTier)
                    ? t('Resolution tier')
                    : t('Resolved width and height sent to the API')
                }
              >
                {resolvedSizeBadgeText}
              </span>
            </div>
          )}
          {showExperimentalSizeHint && (
            <span className='pg-field-hint'>
              {t(
                'Resolutions above 2560 × 1440 are experimental on this model.'
              )}
            </span>
          )}
          {props.params.sizeTier === '8K' && (
            <span className='pg-field-hint'>
              {t(
                '8K high-resolution output takes longer to process and bills at the 8K rate when configured.'
              )}
            </span>
          )}
        </>
      )
    }
    return (
      <>
        <div className='pg-seg-row'>
          {sizeSpec.sizePresets.map((preset) => (
            <button
              key={preset.value}
              type='button'
              disabled={props.disabled}
              onClick={() => props.onChange({ pixelSize: preset.value })}
              className={cn(
                'pg-seg-btn',
                props.params.pixelSize === preset.value && 'is-active'
              )}
            >
              <span>{preset.value}</span>
              <span className='pg-seg-sub'>{preset.ratioLabel}</span>
            </button>
          ))}
        </div>
        <Input
          type='text'
          value={props.params.pixelSize}
          disabled={props.disabled}
          aria-label={t('Custom pixel size')}
          aria-invalid={Boolean(pixelErrorMessage)}
          placeholder={props.profile.defaultPixelSize}
          className='pg-ark-input'
          onChange={(event) =>
            props.onChange({ pixelSize: event.target.value })
          }
        />
        {pixelErrorMessage && (
          <p className='pg-field-error' role='alert'>
            {pixelErrorMessage}
          </p>
        )}
        {!pixelErrorMessage &&
          props.profile.isGptImage &&
          props.profile.pixelRange?.edgeMultiple &&
          props.profile.pixelRange?.maxEdge && (
            <span className='pg-field-hint'>
              {t(
                'Multiples of {{multiple}} px, max edge {{maxEdge}} px, ratio 1:3 to 3:1.',
                {
                  multiple: props.profile.pixelRange.edgeMultiple,
                  maxEdge: props.profile.pixelRange.maxEdge,
                }
              )}
            </span>
          )}
        {showExperimentalSizeHint && (
          <span className='pg-field-hint'>
            {t('Resolutions above 2560 × 1440 are experimental on this model.')}
          </span>
        )}
      </>
    )
  }

  return (
    <>
      {showGeminiImageTaskControl && (
        <div className='pg-field'>
          <span className='pg-field-label'>{t('Image task')}</span>
          <div className='pg-seg-row' role='group' aria-label={t('Image task')}>
            {props.profile.geminiImageTaskOptions.map((task) => (
              <button
                key={task}
                type='button'
                disabled={props.disabled}
                aria-pressed={activeGeminiTask === task}
                onClick={() => handleGeminiImageTaskChange(task)}
                className={cn(
                  'pg-seg-btn',
                  activeGeminiTask === task && 'is-active'
                )}
              >
                {t(getGeminiImageTaskLabelKey(task))}
              </button>
            ))}
          </div>
          {geminiSvgMode && (
            <span className='pg-field-hint'>
              {t(
                'Generates a layered SVG alongside a PNG preview. Search grounding tools are not supported in this mode.'
              )}
            </span>
          )}
        </div>
      )}

      {props.profile.supportsLayerDecomposition && (
        <div className='pg-field'>
          <div className='pg-toggle-item'>
            <div className='pg-toggle-copy'>
              <span className='pg-field-label'>{t('Layer decomposition')}</span>
              <span className='pg-field-hint'>
                {props.profile.seedreamTransfer
                  ? t(
                      'Layers are estimated at the selected limit and billed by the number delivered.'
                    )
                  : t(
                      'Split 1 image into 1 base + up to {{count}} transparent layers',
                      {
                        count: props.profile.supportsLayerDecompositionOptions
                          ? props.profile.maxLayers - 1
                          : props.profile.maxLayers,
                      }
                    )}
              </span>
            </div>
            <Switch
              size='sm'
              checked={props.params.layerDecomposition}
              disabled={props.disabled}
              aria-label={t('Layer decomposition')}
              onCheckedChange={(checked) =>
                props.onChange({
                  layerDecomposition: checked,
                  ...(checked && { imageCount: 1 }),
                })
              }
            />
          </div>

          {layerMode && props.profile.supportsLayerDecompositionOptions && (
            <div className='pg-subpanel'>
              <div className='pg-field'>
                <div className='pg-field-head'>
                  <span className='pg-field-label'>
                    {t('Max output images')}
                  </span>
                  <span className='pg-slider-val tabular-nums'>
                    {props.params.layerMaxImages}
                  </span>
                </div>
                <input
                  type='range'
                  min={2}
                  max={props.profile.maxLayers}
                  step={1}
                  disabled={props.disabled}
                  aria-label={t('Max output images')}
                  value={props.params.layerMaxImages}
                  onChange={(event) =>
                    props.onChange({
                      layerMaxImages: Number(event.target.value),
                    })
                  }
                  className='w-full accent-black dark:accent-white'
                />
              </div>
              {props.profile.supportsLayerTextRecognition && (
                <div className='pg-toggle-item'>
                  <span className='pg-field-label'>{t('Rich text OCR')}</span>
                  <Switch
                    size='sm'
                    checked={props.params.layerTextRecognition}
                    disabled={props.disabled}
                    aria-label={t('Rich text OCR')}
                    onCheckedChange={(checked) =>
                      props.onChange({ layerTextRecognition: checked })
                    }
                  />
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {hasSizeControls && (
        <div className='pg-field'>
          <div className='pg-field-head'>
            <span className='pg-field-label'>{t('Image size')}</span>
            {!layerMode && sizeSpec.supportsCustomPixels && (
              <div
                className='pg-inline-switch'
                role='group'
                aria-label={t('Size mode')}
              >
                <button
                  type='button'
                  disabled={props.disabled}
                  className={cn(
                    'pg-inline-switch-btn',
                    props.params.sizeMode === 'tier' && 'is-active'
                  )}
                  onClick={() => handleSizeModeSwitch('tier')}
                >
                  {t('Resolution tier')}
                </button>
                <button
                  type='button'
                  disabled={props.disabled || batchTier !== undefined}
                  className={cn(
                    'pg-inline-switch-btn',
                    props.params.sizeMode === 'pixels' && 'is-active'
                  )}
                  onClick={() => handleSizeModeSwitch('pixels')}
                >
                  {t('Custom pixels')}
                </button>
              </div>
            )}
          </div>

          {renderSizeSelector()}
        </div>
      )}

      {props.profile.qualityOptions.length > 0 && (
        <div className='pg-field'>
          <span className='pg-field-label'>{t('Quality')}</span>
          <div className='pg-seg-row' role='group' aria-label={t('Quality')}>
            {props.profile.qualityOptions.map((level: ImageQuality) => (
              <button
                key={level}
                type='button'
                disabled={props.disabled}
                onClick={() => props.onChange({ quality: level })}
                className={cn(
                  'pg-seg-btn',
                  props.params.quality === level && 'is-active'
                )}
              >
                {level}
              </button>
            ))}
          </div>
        </div>
      )}

      {props.profile.complexityOptions.length > 0 && (
        <div className='pg-field'>
          <span className='pg-field-label'>{t('Planning complexity')}</span>
          <div
            className='pg-seg-row'
            role='group'
            aria-label={t('Planning complexity')}
          >
            {props.profile.complexityOptions.map((level: ImageComplexity) => (
              <button
                key={level}
                type='button'
                disabled={props.disabled}
                onClick={() => props.onChange({ complexity: level })}
                className={cn(
                  'pg-seg-btn',
                  props.params.complexity === level && 'is-active'
                )}
              >
                {level}
              </button>
            ))}
          </div>
          <span className='pg-field-hint'>
            {t(
              'Controls planning effort before rendering independently of quality.'
            )}
          </span>
        </div>
      )}

      {props.profile.midjourneySyncGrid && (
        <p className='pg-field-hint'>
          {t('Standard sync')} · 4 {t('Images')} · {t('Prompt')}: --ar{' '}
          {props.profile.defaultAspectRatio}
        </p>
      )}
      {props.profile.maxStyleReferences && (
        <>
          <label className='pg-field'>
            <span className='pg-field-label'>{t('Style')}</span>
            <Input
              value={props.params.nijiStyle ?? ''}
              disabled={props.disabled}
              onChange={(event) =>
                props.onChange({ nijiStyle: event.target.value })
              }
            />
          </label>
          <label className='pg-field'>
            <span className='pg-field-label'>
              sref · {t('Reference image URL')} ≤{' '}
              {props.profile.maxStyleReferences}
            </span>
            <Textarea
              rows={2}
              value={props.params.styleReferenceUrls ?? ''}
              disabled={props.disabled}
              placeholder='https://…'
              onChange={(event) =>
                props.onChange({ styleReferenceUrls: event.target.value })
              }
            />
          </label>
        </>
      )}
      {props.profile.styleOptions.length > 0 && (
        <div className='pg-field'>
          <span className='pg-field-label'>{t('Style')}</span>
          <div className='pg-seg-row' role='group' aria-label={t('Style')}>
            {props.profile.styleOptions.map((styleOption: ImageStyleMode) => (
              <button
                key={styleOption}
                type='button'
                disabled={props.disabled}
                onClick={() => props.onChange({ style: styleOption })}
                className={cn(
                  'pg-seg-btn',
                  props.params.style === styleOption && 'is-active'
                )}
              >
                {styleOption}
              </button>
            ))}
          </div>
        </div>
      )}

      {props.creationCount !== undefined && (
        <div className='pg-field'>
          <span className='pg-field-label'>{t('Image count')}</span>
          <div className='pg-image-count-row'>
            <div
              className='pg-seg-row'
              role='group'
              aria-label={t('Image count')}
            >
              {countPresets.map((count) => (
                <button
                  key={count}
                  type='button'
                  disabled={props.disabled}
                  aria-pressed={effectiveImageCount === count}
                  onClick={() => props.onChange({ imageCount: count })}
                  className={cn(
                    'pg-seg-btn',
                    effectiveImageCount === count && 'is-active'
                  )}
                >
                  {t('{{count}} image(s)', { count })}
                </button>
              ))}
            </div>
            {countPresets.length >= creationCounts.length ? (
              <span
                className='pg-slider-val shrink-0 tabular-nums'
                data-testid='pg-image-count-value'
              >
                {t('{{count}} image(s)', { count: effectiveImageCount })}
              </span>
            ) : (
              <Select
                value={effectiveImageCount}
                disabled={props.disabled}
                onValueChange={(imageCount) => {
                  if (imageCount !== null) props.onChange({ imageCount })
                }}
              >
                <SelectTrigger
                  size='sm'
                  aria-label={t('Image count')}
                  className='shrink-0 tabular-nums'
                  data-testid='pg-image-count-value'
                >
                  <SelectValue>
                    {t('{{count}} image(s)', { count: effectiveImageCount })}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent align='end'>
                  {creationCounts.map((count) => (
                    <SelectItem value={count} key={count}>
                      {t('{{count}} image(s)', { count })}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>
          {isSvgFormat && (
            <span className='pg-field-hint'>
              {t('SVG output supports 1 image per request.')}
            </span>
          )}
        </div>
      )}

      {showOutputFormatControl && (
        <div className='pg-field'>
          <span className='pg-field-label'>{t('Output format')}</span>
          <div
            className='pg-seg-row'
            role='group'
            aria-label={t('Output format')}
          >
            {props.profile.outputFormats.map((fmt) => {
              const svgBlocked = fmt === 'svg' && props.referenceCount > 0
              const jpegBlockedByTransparent =
                fmt === 'jpeg' &&
                isGeminiNative &&
                !geminiUpscaleMode &&
                props.params.background === 'transparent'
              let blockedTitle: string | undefined
              if (svgBlocked) {
                blockedTitle = t(
                  'SVG output is only supported without reference images.'
                )
              } else if (jpegBlockedByTransparent) {
                blockedTitle = t(
                  'Outputs an RGBA PNG with native alpha transparency.'
                )
              }
              return (
                <button
                  key={fmt}
                  type='button'
                  disabled={
                    props.disabled ||
                    svgBlocked ||
                    jpegBlockedByTransparent ||
                    (!formatSupportsTransparency(fmt) &&
                      props.params.background === 'transparent' &&
                      !nonTransparentBackground)
                  }
                  title={blockedTitle}
                  onClick={() => handleOutputFormatChange(fmt)}
                  className={cn(
                    'pg-seg-btn',
                    props.params.outputFormat === fmt && 'is-active'
                  )}
                >
                  {fmt.toUpperCase()}
                </button>
              )
            })}
          </div>
          {layerMode && (
            <span className='pg-field-hint'>
              {t(
                'Applies to the base image only; extracted layers always output PNG.'
              )}
            </span>
          )}
          {showCompressionControl && (
            <div className='pg-subpanel'>
              <div className='pg-field-head'>
                <span className='pg-field-label'>
                  {t('Output compression')}
                </span>
                <span className='pg-slider-val tabular-nums'>
                  {props.params.outputCompression}%
                </span>
              </div>
              <input
                type='range'
                min={0}
                max={100}
                step={5}
                disabled={props.disabled}
                aria-label={t('Output compression')}
                value={props.params.outputCompression}
                onChange={(event) =>
                  props.onChange({
                    outputCompression: Number(event.target.value),
                  })
                }
                className='w-full accent-black dark:accent-white'
              />
            </div>
          )}
          {showGifControls && (
            <div className='pg-subpanel'>
              <div className='pg-field'>
                <div className='pg-field-head'>
                  <span className='pg-field-label'>{t('Frame count')}</span>
                  <span className='pg-slider-val tabular-nums'>
                    {props.params.frameCount}
                  </span>
                </div>
                <input
                  type='range'
                  min={2}
                  max={16}
                  step={1}
                  disabled={props.disabled}
                  aria-label={t('Frame count')}
                  value={props.params.frameCount}
                  onChange={(event) =>
                    props.onChange({ frameCount: Number(event.target.value) })
                  }
                  className='w-full accent-black dark:accent-white'
                />
              </div>
              <div className='pg-field'>
                <div className='pg-field-head'>
                  <span className='pg-field-label'>{t('Frame duration')}</span>
                  <span className='pg-slider-val tabular-nums'>
                    {props.params.frameDurationMs} ms
                  </span>
                </div>
                <input
                  type='range'
                  min={20}
                  max={2000}
                  step={10}
                  disabled={props.disabled}
                  aria-label={t('Frame duration')}
                  value={props.params.frameDurationMs}
                  onChange={(event) =>
                    props.onChange({
                      frameDurationMs: Number(event.target.value),
                    })
                  }
                  className='w-full accent-black dark:accent-white'
                />
              </div>
            </div>
          )}
        </div>
      )}

      {showBackgroundControl && (
        <div className='pg-field'>
          <span className='pg-field-label'>{t('Background alpha')}</span>
          <div
            className='pg-seg-row'
            role='group'
            aria-label={t('Background alpha')}
          >
            {props.profile.backgroundOptions.map((bg) => (
              <button
                key={bg}
                type='button'
                disabled={
                  props.disabled ||
                  (bg === 'transparent' &&
                    props.profile.outputFormats.length > 0 &&
                    !transparentFormat)
                }
                onClick={() => handleBackgroundChange(bg)}
                className={cn(
                  'pg-seg-btn',
                  props.params.background === bg && 'is-active'
                )}
              >
                {t(getBackgroundLabelKey(bg))}
              </button>
            ))}
          </div>
          {props.params.background === 'transparent' &&
            props.profile.outputFormats.includes('webp') && (
              <span className='pg-field-hint'>
                {t('Transparent background requires PNG or WEBP output.')}
              </span>
            )}
          {props.params.background === 'transparent' && isGeminiNative && (
            <span className='pg-field-hint'>
              {t('Outputs an RGBA PNG with native alpha transparency.')}
            </span>
          )}
        </div>
      )}

      {props.profile.inputFidelityOptions.length > 0 &&
        props.referenceCount > 0 && (
          <div className='pg-field'>
            <span className='pg-field-label'>{t('Input fidelity')}</span>
            <div
              className='pg-seg-row'
              role='group'
              aria-label={t('Input fidelity')}
            >
              {props.profile.inputFidelityOptions.map(
                (fidelity: ImageInputFidelity) => (
                  <button
                    key={fidelity}
                    type='button'
                    disabled={props.disabled}
                    onClick={() => props.onChange({ inputFidelity: fidelity })}
                    className={cn(
                      'pg-seg-btn',
                      props.params.inputFidelity === fidelity && 'is-active'
                    )}
                  >
                    {fidelity}
                  </button>
                )
              )}
            </div>
            <span className='pg-field-hint'>
              {t(
                'Controls how closely the output preserves faces and details from reference images.'
              )}
            </span>
          </div>
        )}

      {props.profile.optimizePromptModes.length > 1 && !layerMode && (
        <div className='pg-field'>
          <span className='pg-field-label'>{t('Prompt optimization')}</span>
          <div className='pg-seg-row'>
            {props.profile.optimizePromptModes.map((optMode) => (
              <button
                key={optMode}
                type='button'
                disabled={props.disabled}
                onClick={() => props.onChange({ optimizePromptMode: optMode })}
                className={cn(
                  'pg-seg-btn',
                  props.params.optimizePromptMode === optMode && 'is-active'
                )}
              >
                {optMode === 'standard' ? t('Standard') : t('Fast')}
              </button>
            ))}
          </div>
        </div>
      )}

      {props.profile.supportsSequentialGeneration && !layerMode && (
        <div className='pg-field'>
          <span className='pg-field-label'>
            {t('Sequential image generation')}
          </span>
          <div className='pg-seg-row'>
            {(['disabled', 'auto'] as const).map((seqMode) => (
              <button
                key={seqMode}
                type='button'
                disabled={props.disabled}
                onClick={() =>
                  props.onChange({
                    sequentialGeneration: seqMode,
                    imageCount: 1,
                  })
                }
                className={cn(
                  'pg-seg-btn',
                  props.params.sequentialGeneration === seqMode && 'is-active'
                )}
              >
                {seqMode === 'disabled' ? t('Single image') : t('Auto group')}
              </button>
            ))}
          </div>

          {props.params.sequentialGeneration === 'auto' && (
            <div className='pg-subpanel'>
              <div className='pg-field-head'>
                <span className='pg-field-label'>{t('Max group images')}</span>
                <span className='pg-slider-val tabular-nums'>
                  {Math.min(
                    props.params.sequentialMaxImages,
                    maxSequentialImages
                  )}
                </span>
              </div>
              <input
                type='range'
                min={1}
                max={maxSequentialImages}
                step={1}
                disabled={props.disabled}
                aria-label={t('Max group images')}
                value={Math.min(
                  props.params.sequentialMaxImages,
                  maxSequentialImages
                )}
                onChange={(event) =>
                  props.onChange({
                    sequentialMaxImages: Number(event.target.value),
                  })
                }
                className='w-full accent-black dark:accent-white'
              />
              <span className='pg-field-hint'>
                {t('Reference images + generated images must not exceed 15.')}
              </span>
            </div>
          )}
        </div>
      )}

      {showGeminiModalitiesControl && (
        <div className='pg-field'>
          <span className='pg-field-label'>{t('Output modalities')}</span>
          <div
            className='pg-seg-row'
            role='group'
            aria-label={t('Output modalities')}
          >
            {(
              [
                'text-and-image',
                'image-only',
              ] as readonly GeminiResponseModalitiesMode[]
            ).map((modalityMode) => (
              <button
                key={modalityMode}
                type='button'
                disabled={props.disabled}
                onClick={() =>
                  props.onChange({ geminiResponseModalities: modalityMode })
                }
                className={cn(
                  'pg-seg-btn',
                  props.params.geminiResponseModalities === modalityMode &&
                    'is-active'
                )}
              >
                {modalityMode === 'text-and-image'
                  ? t('Text + Image')
                  : t('Image only')}
              </button>
            ))}
          </div>
        </div>
      )}

      {showThinkingLevelControl && (
        <div className='pg-field'>
          <span className='pg-field-label'>{t('Thinking level')}</span>
          <div
            className='pg-seg-row'
            role='group'
            aria-label={t('Thinking level')}
          >
            {props.profile.thinkingLevelOptions.map(
              (level: GeminiThinkingLevel) => (
                <button
                  key={level}
                  type='button'
                  disabled={props.disabled}
                  aria-pressed={props.params.thinkingLevel === level}
                  onClick={() => props.onChange({ thinkingLevel: level })}
                  className={cn(
                    'pg-seg-btn',
                    props.params.thinkingLevel === level && 'is-active'
                  )}
                >
                  {t(REQUEST_PLUGIN_EFFORT_LABELS[level])}
                </button>
              )
            )}
          </div>
          <span className='pg-field-hint'>
            {t(
              'Higher thinking level improves complex layout, text rendering, and multi-reference consistency.'
            )}
          </span>
        </div>
      )}

      {showIncludeThoughtsControl && (
        <div className='pg-field'>
          <div className='pg-toggle-item'>
            <div className='pg-toggle-copy'>
              <span className='pg-field-label'>{t('Include thoughts')}</span>
              <span className='pg-field-hint'>
                {t(
                  'Return intermediate reasoning notes alongside the generated image.'
                )}
              </span>
            </div>
            <Switch
              size='sm'
              checked={props.params.includeThoughts}
              disabled={props.disabled}
              aria-label={t('Include thoughts')}
              onCheckedChange={(checked) =>
                props.onChange({ includeThoughts: checked })
              }
            />
          </div>
        </div>
      )}

      {(showWebSearchControl || showImageSearchControl) && (
        <div className='pg-field'>
          <div className='pg-toggle-grid'>
            {showWebSearchControl && (
              <div className='pg-toggle-item'>
                <div className='pg-toggle-copy'>
                  <span className='pg-field-label'>{t('Web search')}</span>
                  <span className='pg-field-hint'>
                    {t(
                      'Retrieve live web information for timely or real-world subjects.'
                    )}
                  </span>
                </div>
                <Switch
                  size='sm'
                  checked={props.params.webSearch}
                  disabled={props.disabled}
                  aria-label={t('Web search')}
                  onCheckedChange={(checked) =>
                    props.onChange({ webSearch: checked })
                  }
                />
              </div>
            )}
            {showImageSearchControl && (
              <div className='pg-toggle-item'>
                <div className='pg-toggle-copy'>
                  <span className='pg-field-label'>{t('Image search')}</span>
                  <span className='pg-field-hint'>
                    {t(
                      'Ground visual details using Google Image Search results.'
                    )}
                  </span>
                </div>
                <Switch
                  size='sm'
                  checked={props.params.imageSearch}
                  disabled={props.disabled}
                  aria-label={t('Image search')}
                  onCheckedChange={(checked) =>
                    props.onChange({ imageSearch: checked })
                  }
                />
              </div>
            )}
          </div>
        </div>
      )}

      {props.profile.supportsResponseFormat && (
        <div className='pg-field'>
          <span className='pg-field-label'>{t('Response format')}</span>
          <div className='pg-seg-row'>
            {(['url', 'b64_json'] as const).map((fmt) => (
              <button
                key={fmt}
                type='button'
                disabled={props.disabled}
                onClick={() => props.onChange({ responseFormat: fmt })}
                className={cn(
                  'pg-seg-btn',
                  props.params.responseFormat === fmt && 'is-active'
                )}
              >
                {fmt === 'url' ? 'URL' : 'Base64'}
              </button>
            ))}
          </div>
        </div>
      )}

      {props.profile.supportsPromptEnhance && (
        <div className='pg-field'>
          <div className='pg-toggle-grid'>
            <div className='pg-toggle-item'>
              <div className='pg-toggle-copy'>
                <span className='pg-field-label'>
                  {t('Prompt enhancement')}
                </span>
              </div>
              <Switch
                size='sm'
                checked={props.params.promptEnhance}
                disabled={props.disabled}
                aria-label={t('Prompt enhancement')}
                onCheckedChange={(checked) =>
                  props.onChange({ promptEnhance: checked })
                }
              />
            </div>
          </div>
        </div>
      )}

      {showDeliveryModeControl && (
        <div className='pg-field'>
          <span className='pg-field-label'>{t('Delivery mode')}</span>
          <div
            className='pg-seg-row'
            role='group'
            aria-label={t('Delivery mode')}
          >
            <button
              type='button'
              disabled={props.disabled}
              aria-pressed={activeDeliveryMode === 'sync'}
              onClick={() =>
                props.onChange({ stream: false, asyncTask: false })
              }
              className={cn(
                'pg-seg-btn',
                activeDeliveryMode === 'sync' && 'is-active'
              )}
            >
              {t('Standard sync')}
            </button>
            <button
              type='button'
              disabled={props.disabled}
              aria-pressed={activeDeliveryMode === 'async'}
              onClick={() => props.onChange({ stream: false, asyncTask: true })}
              className={cn(
                'pg-seg-btn',
                activeDeliveryMode === 'async' && 'is-active'
              )}
            >
              {t('Async task')}
            </button>
            {props.profile.supportsStream && (
              <button
                type='button'
                disabled={props.disabled}
                aria-pressed={activeDeliveryMode === 'stream'}
                onClick={() =>
                  props.onChange({ stream: true, asyncTask: false })
                }
                className={cn(
                  'pg-seg-btn',
                  activeDeliveryMode === 'stream' && 'is-active'
                )}
              >
                {t('Stream keepalive')}
              </button>
            )}
          </div>
          {recommendedDeliveryMode && (
            <span
              className='pg-field-hint'
              data-testid='pg-image-delivery-recommendation'
            >
              {t('Recommended mode for this model: {{mode}}', {
                mode: t(getDeliveryModeLabelKey(recommendedDeliveryMode)),
              })}{' '}
              {t(
                'Used by default in Playground and Canvas; external API callers can still choose freely.'
              )}
            </span>
          )}
        </div>
      )}
    </>
  )
}
