# Native handler selection

The viewer separates source capability eligibility from metadata recommendations. Every capability-eligible handler remains selectable through Open With. Automatic selection performs cancellable content detection; explicit requests and saved associations bypass it. Exact-resource preferences and MIME/extension preferences persist independently, with the exact-resource preference taking precedence.

The native video handler inspects at most 389 bytes for three MPEG-TS or BDAV packet sync bytes before automatically opening `video/mp2t`. The filesystem source issues an authenticated bounded HTTP Range request and accepts the empty-file `416 bytes */0` response. Malformed ranges, incomplete bodies and missing files reject rather than becoming successful previews.

`pnpm run test:host-contract` checks built Config/theme services, capability eligibility, association precedence, cancellation on registration unload, MPEG-TS/BDAV detection and HTTP Range handling. These checks do not substitute for the native sidebar preview, editing, close and Save As browser acceptance.
