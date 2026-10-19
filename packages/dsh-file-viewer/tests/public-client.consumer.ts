/** Built public type consumption: this fixture must resolve through package exports. */
import type { ResourceCapabilities, ResourceHandler } from '@dsh-external/dsh-file-viewer/client'

export const supportsText: ResourceHandler['supports'] = (capabilities: ResourceCapabilities) => capabilities.text
export const supportsStream: ResourceHandler['supports'] = (capabilities: ResourceCapabilities) => capabilities.stream
