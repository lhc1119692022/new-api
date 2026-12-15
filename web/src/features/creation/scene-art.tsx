import { Fragment, useId, useState } from 'react'

import type { CreationPreset } from './presets'

const palettes = {
  image: ['#25211d', '#191613', '#0d0c0b'],
  video: ['#211c18', '#151210', '#0a0908'],
  chat: ['#171615', '#121316', '#0b0b0c'],
  audio: ['#191614', '#131418', '#0b0b0d'],
} as const

export function SceneArt({
  scene,
}: {
  scene: Pick<CreationPreset, 'id' | 'mode' | 'cover_url'> & {
    prompt?: string
    parameters?: Record<string, unknown>
  }
}) {
  const id = useId()
  const [failedCover, setFailedCover] = useState<string>()
  if (scene.cover_url && failedCover !== scene.cover_url) {
    return (
      <img
        src={scene.cover_url}
        alt=''
        referrerPolicy='no-referrer'
        loading='lazy'
        decoding='async'
        onError={() => setFailedCover(scene.cover_url)}
      />
    )
  }

  const [start, middle, end] = palettes[scene.mode]
  return (
    <svg
      viewBox='0 0 400 300'
      preserveAspectRatio='xMidYMid slice'
      aria-hidden='true'
    >
      <defs>
        <linearGradient id={id} x1='0' y1='0' x2='1' y2='1'>
          <stop offset='0' stopColor={start} />
          <stop offset='.52' stopColor={middle} />
          <stop offset='1' stopColor={end} />
        </linearGradient>
      </defs>
      <rect width='400' height='300' fill={`url(#${id})`} />
      <g stroke='#ffffff' strokeOpacity='0.06' strokeWidth='1'>
        <line x1='80' y1='0' x2='80' y2='300' />
        <line x1='200' y1='0' x2='200' y2='300' />
        <line x1='320' y1='0' x2='320' y2='300' />
        <line x1='0' y1='100' x2='400' y2='100' />
        <line x1='0' y1='200' x2='400' y2='200' />
      </g>
      {scene.mode === 'chat' && (
        <g>
          <rect
            x='92'
            y='56'
            width='216'
            height='134'
            rx='12'
            fill='#ffffff'
            fillOpacity='0.035'
            stroke='#ffffff'
            strokeOpacity='0.14'
          />
          <rect
            x='112'
            y='82'
            width='84'
            height='6'
            rx='3'
            fill='#ffffff'
            fillOpacity='0.3'
          />
          <rect
            x='112'
            y='104'
            width='156'
            height='5'
            rx='2.5'
            fill='#ffffff'
            fillOpacity='0.16'
          />
          <rect
            x='126'
            y='122'
            width='128'
            height='5'
            rx='2.5'
            fill='#93c5fd'
            fillOpacity='0.34'
          />
          <rect
            x='126'
            y='140'
            width='142'
            height='5'
            rx='2.5'
            fill='#ffffff'
            fillOpacity='0.14'
          />
          <circle
            cx='284'
            cy='118'
            r='14'
            fill='none'
            stroke='#e4c39b'
            strokeOpacity='0.38'
          />
        </g>
      )}
      {scene.mode === 'audio' && (
        <g fill='none'>
          <path
            d='M24 134 C78 134, 96 86, 146 86 C196 86, 212 178, 258 178 C306 178, 326 84, 378 84'
            stroke='#f59e0b'
            strokeOpacity='0.48'
            strokeWidth='1.8'
          />
          <path
            d='M24 134 C82 134, 102 104, 152 104 C202 104, 216 160, 264 160 C310 160, 330 102, 378 102'
            stroke='#ffffff'
            strokeOpacity='0.24'
            strokeWidth='1.2'
          />
          <circle
            cx='282'
            cy='122'
            r='54'
            stroke='#ffffff'
            strokeOpacity='0.12'
          />
          <circle
            cx='282'
            cy='122'
            r='84'
            stroke='#ffffff'
            strokeOpacity='0.06'
          />
        </g>
      )}
      {scene.mode === 'video' && (
        <>
          <rect
            x='116'
            y='66'
            width='168'
            height='102'
            rx='12'
            fill='#ffffff0a'
            stroke='#ffffff38'
            strokeWidth='1.2'
          />
          {Array.from({ length: 8 }, (_, index) => (
            <Fragment key={index}>
              <rect
                x={128 + index * 19}
                y='74'
                width='8'
                height='5'
                rx='1.5'
                fill='#ffffff38'
              />
              <rect
                x={128 + index * 19}
                y='155'
                width='8'
                height='5'
                rx='1.5'
                fill='#ffffff38'
              />
            </Fragment>
          ))}
          <circle cx='200' cy='117' r='16' fill='#ffffffd8' />
          <path d='M195 109 209 117 195 125Z' fill='#141210' />
        </>
      )}
      {scene.mode === 'image' && (
        <>
          <rect
            x='128'
            y='56'
            width='144'
            height='106'
            rx='12'
            fill='#ffffff08'
            stroke='#ffffff26'
            transform='rotate(-5 200 109)'
          />
          <rect
            x='120'
            y='62'
            width='156'
            height='110'
            rx='12'
            fill='#ffffff0d'
            stroke='#ffffff42'
            strokeWidth='1.2'
          />
          <circle cx='236' cy='92' r='10' fill='#ffffff52' />
          <path
            d='M132 158 176 114 202 140 222 122 264 158Z'
            fill='#ffffff28'
          />
        </>
      )}
    </svg>
  )
}
