import { lazy, Suspense, type MutableRefObject } from 'react'
import { Box } from 'rsuite'

const MonacoEditor = lazy(() => import('./MonacoEditor'))

interface EditorProps {
  onExecution: MutableRefObject<(() => Promise<void>) | undefined>
}

const Editor: React.FunctionComponent<EditorProps> = ({ onExecution }) => (
  <Suspense fallback={
    <Box
      flex={1}
      minh={220}
      minw={0}
      overflow="hidden"
      display="flex"
      alignItems="center"
      justifyContent="center"
      aria-busy="true"
      aria-label="Loading code editor"
    >
      Loading editor…
    </Box>
  }>
    <MonacoEditor onExecution={onExecution} />
  </Suspense>
)

export default Editor
