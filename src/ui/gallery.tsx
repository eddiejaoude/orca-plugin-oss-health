import { Dashboard, type DashboardActions } from './dashboard.tsx'
import { examples } from './fixtures.ts'
import { render } from './vendor/preact/src/index.js'

// Only used by the explicit development gallery. It never sends requests to a worker.
const inactive = () => {}
const actions: DashboardActions = {
  refresh: inactive,
  audit: inactive,
  settings: inactive,
  target: inactive,
  fork: inactive,
  review: inactive,
  exclude: inactive,
  restore: inactive,
  external: inactive,
  copy: inactive,
  exportReport: inactive,
}

const root = document.getElementById('root')
if (root)
  render(
    <div class="gallery">
      {examples.map(({ label, state }) => (
        <section key={label} class="gallery-example" inert>
          <div class="gallery-label">Design fixture · {label}</div>
          <Dashboard state={state} actions={actions} />
        </section>
      ))}
    </div>,
    root,
  )
