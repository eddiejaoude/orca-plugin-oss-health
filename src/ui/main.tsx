import { render } from './vendor/preact/src/index.js'

function App() {
  return (
    <main>
      <h1>Open Source Health</h1>
    </main>
  )
}

const root = document.getElementById('root')
if (root) render(<App />, root)
