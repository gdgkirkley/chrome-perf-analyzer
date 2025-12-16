# Chrome Trace Flamegraph Analyzer

CLI tools for compressing and analyzing Chrome Performance traces. Designed to work with AI assistants like Claude for root cause analysis of performance issues.

## Installation

```bash
npm install
```

To install globally:

```bash
npm link
```

## Tools

### compress-flamegraph

Compresses Chrome Performance trace files for AI analysis.

```bash
node compress-flamegraph.js <trace.json> [options]
```

**Options:**

| Flag | Description |
|------|-------------|
| `-t, --tier <level>` | Compression tier: `summary`, `diagnostic` (default), `full` |
| `-o, --output <file>` | Output file path |
| `-f, --format <fmt>` | Output format: `json` (default) or `text` |
| `-v, --verbose` | Show processing progress |
| `-h, --help` | Show help message |

**Compression Tiers:**

| Tier | Output Size | Use Case |
|------|-------------|----------|
| `summary` | ~50KB | Quick health checks, sharing |
| `diagnostic` | ~500KB | Root cause analysis (recommended) |
| `full` | ~5MB+ | Deep investigation, all details |

**Example:**

```bash
# Default diagnostic tier
compress-flamegraph trace.json

# Quick summary
compress-flamegraph trace.json -t summary

# Full detail with text output
compress-flamegraph trace.json -t full -f text
```

### analyze-flamegraph

Compresses traces and prepares them for AI analysis with domain-specific prompts for React, AngularJS 1.5, and ngReact.

```bash
node analyze-flamegraph.js <trace.json> [options]
```

**Options:**

| Flag | Description |
|------|-------------|
| `-s, --sourcemap <file>` | Sourcemap file for resolving minified code (can specify multiple) |
| `-S, --sourcemap-dir <dir>` | Directory containing sourcemap files |
| `-o, --output <file>` | Output file for the analysis prompt |
| `-r, --run` | Run Claude Code directly with the prompt |
| `-t, --tier <level>` | Compression tier (default: `diagnostic`) |
| `-v, --verbose` | Show processing progress |
| `-h, --help` | Show help message |

**Example:**

```bash
# Generate analysis prompt file
analyze-flamegraph trace.json

# With sourcemaps for better code references
analyze-flamegraph trace.json -s dist/main.js.map -s dist/vendor.js.map

# Load all sourcemaps from a directory
analyze-flamegraph trace.json -S ./dist

# Run Claude directly
analyze-flamegraph trace.json --run
```

## Workflow

1. **Record a trace** in Chrome DevTools:
   - Open DevTools (F12)
   - Go to Performance tab
   - Click Record, reproduce the slow interaction, click Stop
   - Save the trace (right-click → Save profile)

2. **Compress and analyze:**

   ```bash
   # Option A: Generate prompt file to paste into Claude
   analyze-flamegraph trace.json
   # Opens trace-analysis-prompt.md

   # Option B: Run Claude Code directly
   analyze-flamegraph trace.json --run
   ```

3. **For minified code**, add sourcemaps:

   ```bash
   analyze-flamegraph trace.json -S ./dist/sourcemaps
   ```

## Output

The compressed output includes:

- **Summary**: Total time, category breakdown (scripting/rendering/painting)
- **Performance Issues**: Detected problems with severity and recommendations
- **Top Functions**: Slowest functions by self-time and total time
- **Long Tasks**: Tasks exceeding threshold duration
- **Event Timeline**: Chronological view of significant events
- **CPU Profiler Samples**: Hot functions from V8 profiler
- **Frame Analysis**: FPS, dropped frames, smoothness metrics
- **Network Requests**: Slowest network requests

## Performance Issues Detected

The analyzer identifies:

- **Long Tasks**: Main thread blocking >50ms
- **Layout Thrashing**: Excessive layout/style recalculations
- **Expensive Scripts**: Functions taking >100ms total
- **GC Pressure**: High garbage collection time
- **Slow Event Handlers**: Event handlers >100ms

## AI Analysis Domains

The analysis prompt includes domain knowledge for:

- **React**: Re-renders, effects, state cascades, context thrashing
- **AngularJS 1.5**: $digest storms, watchers, deep comparison
- **ngReact Bridge**: Prop serialization, change detection mismatch, callback wrapping

## Dependencies

- `source-map` (optional): For resolving minified code to original source locations

## License

ISC
