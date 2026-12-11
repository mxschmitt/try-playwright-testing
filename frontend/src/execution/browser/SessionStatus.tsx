import type { SessionStatusProps } from '../react/presentation'
import BrowserProgress from './Progress'

export default function BrowserSessionStatus({ running, resetting, error, reset, run }: SessionStatusProps) {
  return <div>
    <BrowserProgress error={error} run={run} runDisabled={running || resetting} actions={<button onClick={reset} disabled={running || resetting}>
      {resetting ? 'Resetting Linux…' : 'Reset Linux'}
    </button>} />
    <p style={{ fontSize: 11, lineHeight: 1.6, color: 'var(--app-muted)', margin: '0 0 14px' }}>
      Linux stays ready between Runs; Node and Chromium start fresh.
      The supplied example works offline. External websites need a network relay.
    </p>
  </div>
}
