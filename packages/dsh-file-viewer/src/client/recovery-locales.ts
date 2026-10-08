/** Locale-owned explicit archive and draft recovery. */
import type {} from '@deepseek-ai/dsh-client-ui-slots'
import type { ViewerRecoveryKey } from './RecoveryButton.tsx'

/** Recovery copy namespace. */
export const RECOVERY_NS = 'file-viewer-recovery'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Explicit file-viewer archive recovery. */
    'file-viewer-recovery': ViewerRecoveryKey
  }
}

/** English recovery controls. */
export const recoveryEn: Record<ViewerRecoveryKey, string> = {
  recover: 'Recover a view or draft', close: 'Close', candidate: 'Original view or draft', chooseCandidate: 'Choose an original record',
  source: 'Open using Session', chooseSource: 'Choose a specific Session', originalSource: 'Original Session',
  missingSource: 'The original Session is unavailable or its attribution is missing. Choose a specific Session to continue; the original record is retained.',
  changedSource: 'Original records stay unchanged. Any browser draft opens as a separate recovery copy in the Session you chose; use Save As to publish that copy.',
  draftOnly: 'Browser draft', open: 'Reopen selected record', opening: 'Reopening…', empty: 'No recoverable records were found.',
  pending: 'Waiting for the Session catalog…', unreadable: 'Some archived records could not be read. Their original data is retained.', copyName: 'Recovered draft', writtenCopy: 'The copy was written; the original view and draft are retained',
}

/** Chinese recovery controls. */
export const recoveryZh: Record<ViewerRecoveryKey, string> = {
  recover: '恢复视图或草稿', close: '关闭', candidate: '原视图或草稿', chooseCandidate: '选择原始记录',
  source: '使用会话打开', chooseSource: '选择一个明确的会话', originalSource: '原会话',
  missingSource: '原会话不可用或源归属缺失。请明确选择一个会话后继续；原始记录会保留。',
  changedSource: '原始记录保持不变。若有浏览器草稿，它将在你选择的会话中作为独立恢复副本打开；可用“另存为”保存该副本。',
  draftOnly: '浏览器草稿', open: '重新打开所选记录', opening: '正在重新打开…', empty: '未找到可恢复的记录。',
  pending: '正在等待会话目录…', unreadable: '部分归档记录无法读取；原始数据仍然保留。', copyName: '恢复的草稿', writtenCopy: '副本已写入；原视图和草稿仍然保留',
}
