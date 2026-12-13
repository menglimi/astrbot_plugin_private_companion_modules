# AstrBot Private Companion optional modules

This repository stores optional Companion Cottage modules outside the AstrBot plugin package. The plugin downloads each selected module on demand and verifies every file against its SHA-256 manifest before installing it in browser storage.

## Modules

- role-animation-studio provides character generation and animation editing.
- misans-fonts provides MiSans regular and semibold fonts. The Cottage falls back to system fonts when this module is absent.

The public catalog.json points to independently versioned module tags. Keep a module's version tag immutable. To publish a module update, change only that module's files and manifest, create a new tag for that module, and update its entry in catalog.json.

The repository-level LICENSE covers the plugin-authored module code where applicable. Third-party libraries, fonts, and assets retain the notices and licenses included alongside their files. MiSans is distributed under the terms in modules/misans-fonts/MiSans-license.pdf.
