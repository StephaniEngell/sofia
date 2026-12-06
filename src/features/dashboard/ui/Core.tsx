import type { CSSProperties } from 'react'
import { useStore } from '../../../store'
import { SofiaAvatar } from '../../avatar'
import { Icon } from './Icon'

const segments = Array.from({ length: 100 }, (_, index) => ({
  angle: index * 3.6,
  major: index % 5 === 0,
}))

export function Core() {
  const { reactor } = useStore((state) => state.ui)
  const level = useStore((state) => Math.round(state.level * 8) / 8)
  if (!reactor.visible) return null

  const style = {
    '--core-tone': reactor.color ?? 'var(--dashboard-accent)',
    '--core-scale': reactor.scale,
    '--core-intensity': reactor.intensity,
    '--core-spin': reactor.spin === 0 ? 'paused' : 'running',
    '--core-period': `${52 / (reactor.spin || 1)}s`,
    '--core-level': level,
  } as CSSProperties

  return (
    <div className="dashboard-core" data-style={reactor.style} style={style} aria-hidden="true">
      <div className="dashboard-core-bloom" />
      <SofiaAvatar />
      <svg className="dashboard-reticle" viewBox="0 0 520 520" fill="none">
        <circle cx="260" cy="260" r="246" className="dashboard-ring-faint" />
        <circle cx="260" cy="260" r="230" className="dashboard-ring-dashed" />
        <circle cx="260" cy="260" r="208" className="dashboard-ring-faint" />
        <circle cx="260" cy="260" r="184" className="dashboard-ring-faint" />
        <g className="dashboard-ticks">
          {segments.map(({ angle, major }) => (
            <line key={angle} x1="260" y1={major ? 36 : 32} x2="260" y2="28"
              transform={`rotate(${angle} 260 260)`} opacity={major ? 0.72 : 0.3} />
          ))}
        </g>
        <g className="dashboard-scan-arcs">
          <path d="M57 111 A252 252 0 0 1 194 17 M471 122 A252 252 0 0 1 495 351 M340 499 A252 252 0 0 1 178 498" />
          <path d="M48 323 A222 222 0 0 1 57 171 M381 74 A222 222 0 0 1 463 172 M455 366 A222 222 0 0 1 376 449" opacity=".45" />
        </g>
        <g className="dashboard-crosshair">
          <path d="M260 4v21m0 470v21M4 260h21m470 0h21" />
          <path d="M255 49h10m-5-5v10m-5 417h10m-5-5v10M49 255v10m-5-5h10m417-5v10m-5-5h10" />
        </g>
      </svg>
    </div>
  )
}

const wave = [3, 4, 3, 6, 5, 8, 4, 9, 13, 7, 16, 10, 23, 12, 26, 16, 9, 17, 8, 13, 7, 5, 9, 4, 6, 3, 4, 3, 5, 3, 2]

export function Signal() {
  const level = useStore((state) => Math.round(state.level * 12) / 12)

  return (
    <div className="dashboard-signal" aria-hidden="true">
      {wave.map((height, index) => (
        <i key={index} style={{ height: (height * (0.42 + level * 1.7)) + 2 }} />
      ))}
    </div>
  )
}

export function CoreMark({ size = 22 }: { size?: number }) {
  return <span className="dashboard-core-mark"><Icon name="core" size={size} /></span>
}
