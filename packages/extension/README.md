# nuXmv Language Support (Unofficial)

Language support for [nuXmv](https://nuxmv.fbk.eu) and NuSMV models (`.smv`, `.xmv`).

> **Unofficial.** This extension is a community project. It is not affiliated with, endorsed by, or supported by Fondazione Bruno Kessler (FBK), which develops nuXmv. nuXmv and NuSMV are the names of their respective tools and are used here only to describe compatibility.

## Features

- Syntax highlighting
- Language server (can be turned off): diagnostics, completion, hover, go to definition, find references, outline, semantic highlighting
- Run the current model with nuXmv and get a pass/fail summary of its specifications
- **▶ Check** links above each property to check just that one (`nuXmv -n <index>`); properties of submodules get one link per instance
- Counterexamples shown as a table (variables × steps) with changed values highlighted and the loop start marked
- Stop a run, or let it time out
- Interactive nuXmv shell in the integrated terminal

## Requirements

This extension does not ship nuXmv. Download it from [nuxmv.fbk.eu](https://nuxmv.fbk.eu/download.html), then either:

- put `nuXmv` on your `PATH`, or
- set `nuxmv.executablePath` to the binary.

NuSMV works too: point `nuxmv.executablePath` at the `NuSMV` binary.

**nuXmv license:** nuXmv is distributed by FBK under its own license, which allows academic and non-commercial use. Commercial use requires a separate license from FBK. You obtain and use nuXmv under FBK's terms; this extension only runs the binary you install.

The language features work without nuXmv installed. The **▶ Check** links come from the language server, so they need `nuxmv.enableLsp`. They are not shown for models with arrays of module instances, where the property order can't be determined reliably.

## Usage

Open a `.smv` file and click **▶** in the editor title bar, or run **nuXmv: Run Current Model** from the Command Palette. Output appears in the **nuXmv Run** output channel. Click **⏹** (or **nuXmv: Stop Run**) to stop it.

| Command | Description |
| --- | --- |
| `nuXmv: Run Current Model` | Save and check the current model, output in the *nuXmv Run* channel |
| `nuXmv: Stop Run` | Stop the running check |
| `nuXmv: Run Current Model in Terminal` | Run the check in an integrated terminal |
| `nuXmv: New Interactive Shell` | Start `nuXmv -int` in a terminal |
| `nuXmv: Restart Language Server` | Restart the language server |
| `nuXmv: Open Settings` | Show this extension's settings |

## Settings

| Setting | Default | Description |
| --- | --- | --- |
| `nuxmv.enableLsp` | `true` | Turn the language server on or off |
| `nuxmv.executablePath` | `""` | Path to nuXmv; empty means `nuXmv` on `PATH` |
| `nuxmv.timeout` | `0` | Stop a run after this many seconds (`0` = no limit) |
| `nuxmv.run.disableCounterexamples` | `false` | `-dcx` |
| `nuxmv.run.coneOfInfluence` | `false` | `-coi` |
| `nuxmv.run.dynamicReordering` | `false` | `-dynamic` |
| `nuxmv.run.bmc` | `false` | `-bmc` (SAT-based bounded model checking) |
| `nuxmv.run.bmcLength` | `0` | `-bmc_length k` (only with `bmc`; `0` = nuXmv default) |
| `nuxmv.run.verbosity` | `0` | `-v level` |
| `nuxmv.run.sourceScript` | `""` | `-source file`: run a command script (end it with `quit`) |
| `nuxmv.defaultRunArgs` | `[]` | Any other arguments, passed before the model file |
| `nuxmv.revealRunOutput` | `always` | When to show the output channel: `always`, `onFailure`, `never` |
| `nuxmv.disableSemanticChecksOnLargeFiles` | `true` | Skip the language server for very large files |
| `nuxmv.semanticChecksMaxLines` | `10000` | Line limit for the setting above |

Engines such as IC3 or the infinite-state (MathSAT) checks are only available as interactive commands. Put them in a script and set `nuxmv.run.sourceScript`, for example:

```
go_msat
msat_check_ltlspec_bmc -k 20
quit
```

See the nuXmv user manual for the available commands.

## License

This extension is MIT licensed (see [LICENSE](LICENSE)). Notices for the bundled third-party packages are in `ThirdPartyNotices.txt`. nuXmv itself is not included and has its own license; see [nuxmv.fbk.eu](https://nuxmv.fbk.eu).
