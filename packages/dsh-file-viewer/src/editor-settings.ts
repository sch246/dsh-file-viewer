/** Theme metadata over native live configuration and the active profile patch. */
import type { Context, Volatile } from '@deepseek-ai/cordis'
import Schema from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-settings'
import { z } from 'zod'
import { FileViewerThemeLoader } from './editor-themes.ts'
import type { FileViewerEditorPreferences, FileViewerEditorSettingsSnapshot, FileViewerEditorSettingsUpdate } from './types.ts'

/** Native live Config fields for shared editor appearance. */
export const editorPreferencesSchema = Schema.object({
  fontFamily: Schema.string().min(1).pattern(/\S/).default('ui-monospace, SFMono-Regular, Consolas, monospace'),
  fontSize: Schema.number().min(8).max(40).default(13),
  theme: Schema.string().min(1).pattern(/\S/).default('auto'),
})
const updateSchema = z.object({
  fontFamily: z.string().min(1).optional(),
  fontSize: z.number().min(8).max(40).optional(),
  theme: z.string().min(1).optional(),
}).strict()

/** Theme metadata reader over the native live Config reference. */
export class FileViewerEditorSettings {
  private readonly themes = new FileViewerThemeLoader()

  /** @param ctx Viewer context with native Config forms. @param preferences Live appearance reference owned by this plugin's Config. */
  constructor(private readonly ctx: Context, private readonly preferences: Volatile<FileViewerEditorPreferences>) {}

  /** @returns Current shared preferences, decoded theme and actual provider document location. */
  async snapshot(): Promise<FileViewerEditorSettingsSnapshot> {
    const preferences = this.preferences.get()
    return {
      preferences,
      themeData: await this.themes.load(preferences.theme, this.ctx.settings.documentPath),
      themeChoices: this.themes.choices(),
      documentPath: this.ctx.settings.documentPath,
    }
  }

  /** @param request Proposed appearance changes. @returns Parsed fields after custom theme validation; persists nothing. */
  async validate(request: FileViewerEditorSettingsUpdate): Promise<FileViewerEditorSettingsUpdate> {
    const patch = updateSchema.parse(request)
    if (patch.fontFamily?.trim() === '' || patch.theme?.trim() === '') throw new Error('file-viewer: editor fontFamily and theme must not be empty')
    if (patch.theme !== undefined) await this.themes.load(patch.theme, this.ctx.settings.documentPath)
    return {
      ...(patch.fontFamily === undefined ? {} : { fontFamily: patch.fontFamily }),
      ...(patch.fontSize === undefined ? {} : { fontSize: patch.fontSize }),
      ...(patch.theme === undefined ? {} : { theme: patch.theme }),
    }
  }

  /** @returns The active profile patch for opening in the browser workbench. */
  async document(): Promise<string> {
    return this.ctx.settings.prepareDocument()
  }
}
