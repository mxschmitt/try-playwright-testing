
import { useEffect, useContext, useRef } from 'react'
import tsWorker from 'monaco-editor/language/typescript/ts.worker?worker'
import editorWorker from 'monaco-editor/editor/editor.worker?worker'
import * as monaco from 'monaco-editor';

import { Box } from 'rsuite'
import { CodeLanguage, CODE_LANG_2_MONACO_LANG } from '../../constants';
import useDarkMode from "../../hooks/useDarkMode"
import { CodeContext } from '../CodeContext';

import staticTypes from './types.txt?raw';

self.MonacoEnvironment = {
	getWorker: function (workerId, label) {
		switch (label) {
			case 'javascript':
			case 'typescript':
				return new tsWorker()
			default:
				return new editorWorker();
		}
	},
    // Can removed once https://github.com/microsoft/vscode/pull/185454 is released.
    createTrustedTypesPolicy: () => undefined,
};

const MONACO_OPTIONS: monaco.editor.IEditorConstructionOptions = {
    minimap: {
        enabled: false
    },
    scrollBeyondLastLine: false,
    hideCursorInOverviewRuler: true,
    overviewRulerLanes: 0,
    scrollbar: {
        vertical: "auto",
        verticalScrollbarSize: 7,
    },
    wordWrap: "on",
    fontFamily: '"SFMono-Regular", Consolas, "Liberation Mono", monospace',
    fontSize: 12,
    lineHeight: 21,
    padding: { top: 16, bottom: 16 },
    renderLineHighlight: 'none',
    smoothScrolling: false,
}

monaco.editor.defineTheme('custom-dark', {
    base: 'vs-dark',
    inherit: true,
    colors: {
        'editor.background': '#141e2b',
        'editor.foreground': '#dce8f5',
        'editorLineNumber.foreground': '#71869e',
        'editorLineNumber.activeForeground': '#a5b6ca',
        'editor.selectionBackground': '#26445b',
        'editorCursor.foreground': '#69d7cf',
        'editorIndentGuide.background1': '#233247',
        'editorWidget.background': '#1b2939',
        'editorWidget.border': '#2a3b4e',
        'editorSuggestWidget.background': '#1b2939',
        'editorSuggestWidget.border': '#2a3b4e',
        'editorSuggestWidget.selectedBackground': '#26445b',
    },
    rules: []
});

interface MonacoEditorProps {
    onExecution: React.MutableRefObject<(() => Promise<void>) | undefined>;
}

const MonacoEditor: React.FunctionComponent<MonacoEditorProps> = ({ onExecution }) => {
    const [darkMode] = useDarkMode()
    const rootNode = useRef<HTMLDivElement>(null);
    const { code, onChange, codeLanguage } = useContext(CodeContext)
    const editorRef = useRef<monaco.editor.IStandaloneCodeEditor>(undefined)
    useEffect(() => {
        if (!rootNode.current)
            return;
        const editor = monaco.editor.create(rootNode.current, {
            value: code,
            language: codeLanguage,
            ...MONACO_OPTIONS,
        });
        editorRef.current = editor;
        editor.onDidChangeModelContent(() => {
            onChange(editor!.getValue())
        });
        editor.getModel()?.updateOptions({
            tabSize: 2
        })
        // @ts-ignore
        window.monacoEditorModel = editor.getModel()
        editor.onKeyDown((event: monaco.IKeyboardEvent) => {
            if (event.keyCode === monaco.KeyCode.Enter && (event.ctrlKey || event.metaKey)) {
                event.preventDefault();
                event.stopPropagation()
                if (onExecution.current) {
                    onExecution.current()
                }
            }
        });
        // @ts-ignore
        editor._standaloneKeybindingService.addDynamicKeybinding("-expandLineSelection", 0, () => {});
        editor.focus()
    }, [rootNode])

    useEffect(() => {
        const editor = editorRef.current
        const node = rootNode.current
        if (!editor || !node) {
            return
        }
        let width = -1
        let height = -1
        const layout = () => {
            const nextWidth = node.clientWidth
            const nextHeight = node.clientHeight
            if (nextWidth === width && nextHeight === height)
                return
            width = nextWidth
            height = nextHeight
            editor.layout({ width, height })
        }
        layout()
        const observer = new ResizeObserver(layout)
        observer.observe(node)
        window.addEventListener('resize', layout)
        return () => {
            observer.disconnect()
            window.removeEventListener('resize', layout)
        }
    }, [rootNode])
    const tsTypesAlreadyLoaded = useRef(false)
    useEffect(()=>{
        if (editorRef.current)
            monaco.editor.setModelLanguage(editorRef.current.getModel()!, CODE_LANG_2_MONACO_LANG[codeLanguage])
        if ([CodeLanguage.PLAYWRIGHT_TEST, CodeLanguage.JAVASCRIPT].includes(codeLanguage) && tsTypesAlreadyLoaded.current === false) {
            tsTypesAlreadyLoaded.current = true
            monaco.typescript.javascriptDefaults.addExtraLib(staticTypes)
            monaco.typescript.javascriptDefaults.setDiagnosticsOptions({
                diagnosticCodesToIgnore: [80001, 7044]
            })
        }
    }, [codeLanguage])

    useEffect(()=>{
        if (code !== editorRef.current?.getValue())
            editorRef.current?.setValue(code || '')
    }, [code, editorRef])

    useEffect(() => {
        monaco.editor.setTheme(darkMode ? 'custom-dark' : 'vs')
    }, [darkMode])

    return (
        <Box ref={rootNode} flex={1} minh={220} minw={0} overflow="hidden" />
    )
}

export default MonacoEditor
