# Native configuration-form migration

The 0.2.1 candidate stores editor appearance in the `dsh-file-viewer` entry's `editorPreferences` volatile Config field. Client writes use the native Config form's revisioned mutation queue; the viewer Remote only validates custom theme selections and reads accepted appearance/theme data. The old SettingsScope registration and Remote write endpoint are removed. The actual profile patch is the Open configuration destination. Relative theme paths resolve beside that patch; an upgrade must explicitly preserve the old path meaning.

Host compilation, runtime bundling and external-project Remote generation passed against `/root/worktrees/dsh-upgrade-file-consumers-host-021`. Two built-artifact checks passed: accepted defaults and invalid font/size plus the three deployment-order refusals; theme validation rejects missing files and unknown fields without changing appearance, while a native runtime reference update reaches the next theme snapshot. Client compilation passed with native 0.2.1 compiler faces and the currently prepared sidebar declarations. Shared native sidebar facade integration and the private browser settings smoke remain separate acceptance work.

No production profile, Session payload, browser draft or managed service was changed. Evidence is under `/root/.codex/tasks/dsh-upgrade-2026-10-08/file-consumers/`.
