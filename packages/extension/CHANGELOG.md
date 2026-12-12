# Change Log

## [0.1.0] - [12.12.2026]

- Initial release (unofficial; not affiliated with FBK).
- Bundled third-party license notices in `ThirdPartyNotices.txt`.
- nuXmv / NuSMV syntax highlighting for `.smv` and `.xmv` files.
- Language server powered by [`@se-buw/nu-xmv-language`](https://www.npmjs.com/package/@se-buw/nu-xmv-language): diagnostics, completion, hover, go to definition, references, document symbols, and semantic highlighting. Can be turned off with `nuxmv.enableLsp`.
- Run the current model with a locally installed nuXmv binary, with a timeout, cancellation, and a pass/fail summary of specification results.
- **▶ Check** code lenses on each property to check it alone (`-n <index>`), including one per submodule instance.
- Counterexample panel: traces rendered as a variables × steps table with changed values highlighted.
- Invariant (`INVARSPEC`) results are now counted in the run summary.
- Settings for common nuXmv options (`-dcx`, `-coi`, `-dynamic`, `-bmc`, `-bmc_length`, `-v`, `-source`) plus free-form extra arguments.
