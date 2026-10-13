/** File downloads share authenticated provider transport independently of preview decoding. */
import { useEffect, useRef, useState } from 'react'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-documentpreview/client'
import { downloadBrowserFile } from '@dsh-external/dsh-user-files/download'
import { userFileTransferUrl } from '@dsh-external/dsh-user-files/transfer'
import type { FileViewerLocaleKey, NS } from './locales.ts'

/** @param props Exact source Session, resolved path and localized labels. @returns A download action retained in every preview state. */
export function FileDownloadButton({ sessionId, path, t }: {
  readonly sessionId: SessionId
  readonly path: string
  readonly t: (key: FileViewerLocaleKey) => string
}) {
  const active = useRef<AbortController>()
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string>()
  useEffect(() => () => { active.current?.abort(new Error('file download view closed')) }, [sessionId, path])
  const download = () => {
    const controller = new AbortController()
    active.current = controller
    setBusy(true)
    setFailure(undefined)
    void downloadBrowserFile(userFileTransferUrl({ sessionId, path }), path.split(/[/\\]/u).at(-1)!, controller.signal)
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setFailure(error instanceof Error ? error.message : String(error))
      }).finally(() => {
        if (!controller.signal.aborted) setBusy(false)
        if (active.current === controller) active.current = undefined
      })
  }
  return <span className="dsh-resource-download">
    <button type="button" disabled={busy} onClick={download}>{t(busy ? 'downloading' : 'download')}</button>
    {failure !== undefined && <span className="dsh-resource-download-failure" role="alert" title={failure}>{t('downloadFailed')}</span>}
  </span>
}

/** @param props Native document path, source Session and viewer locale. @returns The shared download control for native Office and other document previews. */
export function NativeFileDownload({ absolutePath, sessionId, t }: PropsRuntime<'sidebar.right.tab.document.actions'> & PropsLocale<typeof NS>) {
  return <FileDownloadButton key={JSON.stringify([sessionId, absolutePath])} sessionId={sessionId} path={absolutePath} t={t} />
}
