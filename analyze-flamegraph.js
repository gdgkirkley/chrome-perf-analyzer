#!/usr/bin/env node

/**
 * Chrome Trace AI Analyzer
 *
 * Compresses Chrome Performance traces and feeds them to Claude for analysis.
 * Supports sourcemap resolution for minified code.
 * Includes domain knowledge for React, AngularJS 1.5, and ngReact bridge issues.
 *
 * Usage:
 *   analyze-flamegraph trace.json                           # Output prompt to file
 *   analyze-flamegraph trace.json --sourcemap app.js.map    # With sourcemap
 *   analyze-flamegraph trace.json --run                     # Run Claude directly
 */

const fs = require('fs');
const path = require('path');
const { execSync, spawn } = require('child_process');

// Try to load source-map module (optional dependency)
let SourceMapConsumer;
try {
  const sourceMap = require('source-map');
  SourceMapConsumer = sourceMap.SourceMapConsumer;
} catch (e) {
  // source-map not installed, that's okay
}

// Performance analysis knowledge base
const ANALYSIS_PROMPT = `You are a performance debugging expert specializing in React, AngularJS 1.5, and hybrid applications using ngReact.

## Your Task
Analyze the compressed Chrome Performance trace below to identify root causes of performance issues.

## What You're Looking For

### React Performance Issues
- **Excessive re-renders**: Look for repeated FunctionCall events with React-related names (reconciliation, commitWork, etc.)
- **Large component trees**: Many nested function calls during render
- **Expensive effects**: useEffect/useLayoutEffect causing long tasks
- **State update cascades**: Multiple setState calls triggering waterfalls
- **Context thrashing**: Context value changes causing subtree re-renders
- **Missing memoization**: Repeated expensive computations in render path

### AngularJS 1.5 Performance Issues
- **$digest cycle storms**: Look for repeated $digest, $apply in CPU samples
- **Too many watchers**: Large number of watch expressions being evaluated
- **Deep object comparison**: equals(), copy(), angular.equals() in hot paths
- **$scope inheritance issues**: Prototype chain lookups
- **Manual $apply calls**: Triggering unnecessary digest cycles
- **Two-way binding overhead**: Excessive ng-model syncing

### ngReact Bridge Issues (CRITICAL - Common Source of Problems)
- **Prop serialization**: Deep copying objects when passing from Angular to React
- **Change detection mismatch**: Angular $digest triggering React re-renders
- **Callback wrapping**: $apply wrapping React callbacks causing digest storms
- **State synchronization**: Keeping Angular and React state in sync
- **Reference equality**: Angular deep comparison vs React shallow comparison

### Event Handler Issues
- **Slow event handlers**: EventDispatch events >50ms (especially 'change', 'input', 'click')
- **Event delegation problems**: Events bubbling through large DOM trees
- **Debounce missing**: Rapid events (scroll, resize, input) without throttling

### Memory & GC Issues
- **GC pressure**: Many short-lived object allocations
- **Memory leaks**: Retained references preventing garbage collection
- **Large object graphs**: Deep cloning of large data structures

## Analysis Approach

1. **Identify the trigger**: What user action started the slow operation?
   - Look at EventDispatch events and their types (click, change, input, etc.)

2. **Find the bottleneck**: What's consuming the most time?
   - Check topFunctionsBySelfTime for the actual slow code
   - Check cpuProfilerSamples for where CPU time is spent

3. **Trace the call path**: How did we get there?
   - Use eventTimeline to see the sequence of events
   - Use callTreeSummary to see the call hierarchy

4. **Identify the pattern**: Is this a known anti-pattern?
   - Match against the issues listed above

5. **Provide actionable fixes**: What specifically should change?
   - File:line references when available
   - Specific code changes or patterns to apply

## Output Format

Provide your analysis in this structure:

### Executive Summary
(2-3 sentences describing the main performance issue)

### Root Cause Analysis
1. **Trigger Event**: What started it
2. **Primary Bottleneck**: What's slow and why
3. **Contributing Factors**: Other issues making it worse

### Evidence
- Specific events/functions from the trace with times
- CPU profiler data showing hot functions
- Timeline correlation showing cause and effect

### Recommended Fixes
1. (Most impactful fix)
2. (Second fix)
3. (Third fix)

### Code Changes
If source locations are available, provide specific code changes:
\`\`\`
File: path/to/file.js:lineNumber
Issue: Description
Fix: Suggested change
\`\`\`

---

## Compressed Trace Data

`;

// Parse command line arguments
function parseArgs() {
  const args = process.argv.slice(2);
  const options = {
    inputFile: null,
    outputFile: null,
    sourcemapFiles: [],
    sourcemapDir: null,
    runClaude: false,
    verbose: false,
    tier: 'diagnostic',
  };

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--sourcemap' || arg === '-s') {
      options.sourcemapFiles.push(args[++i]);
    } else if (arg === '--sourcemap-dir' || arg === '-S') {
      options.sourcemapDir = args[++i];
    } else if (arg === '--output' || arg === '-o') {
      options.outputFile = args[++i];
    } else if (arg === '--run' || arg === '-r') {
      options.runClaude = true;
    } else if (arg === '--tier' || arg === '-t') {
      options.tier = args[++i];
    } else if (arg === '--verbose' || arg === '-v') {
      options.verbose = true;
    } else if (arg === '--help' || arg === '-h') {
      printHelp();
      process.exit(0);
    } else if (!arg.startsWith('-')) {
      options.inputFile = arg;
    }
  }

  if (!options.inputFile) {
    console.error('Error: No input file specified\n');
    printHelp();
    process.exit(1);
  }

  if (!options.outputFile && !options.runClaude) {
    const baseName = path.basename(options.inputFile, '.json');
    options.outputFile = path.join(
      path.dirname(options.inputFile),
      `${baseName}-analysis-prompt.md`
    );
  }

  return options;
}

function printHelp() {
  console.log(`
Chrome Trace AI Analyzer

Compresses Chrome Performance traces and prepares them for AI analysis.
Includes domain knowledge for React, AngularJS 1.5, and ngReact.

Usage: analyze-flamegraph <trace.json> [options]

Options:
  -s, --sourcemap <file>      Sourcemap file for resolving minified code
                              (can specify multiple times)
  -S, --sourcemap-dir <dir>   Directory containing sourcemap files
  -o, --output <file>         Output file for the analysis prompt
  -r, --run                   Run Claude Code directly with the prompt
  -t, --tier <level>          Compression tier: summary, diagnostic, full
                              (default: diagnostic)
  -v, --verbose               Show processing progress
  -h, --help                  Show this help message

Examples:
  # Generate analysis prompt file
  analyze-flamegraph trace.json

  # With sourcemaps for better code references
  analyze-flamegraph trace.json -s dist/main.js.map -s dist/vendor.js.map

  # Run Claude directly
  analyze-flamegraph trace.json --run

  # Full workflow with sourcemaps
  analyze-flamegraph trace.json -S ./dist --run

Workflow:
  1. Export trace from Chrome DevTools (Performance tab → Save trace)
  2. Run this tool to compress and prepare for analysis
  3. Either:
     a) Open the output .md file and paste into Claude
     b) Use --run to invoke Claude Code directly
`);
}

// Load and parse sourcemaps
async function loadSourcemaps(options) {
  if (!SourceMapConsumer) {
    if (options.sourcemapFiles.length > 0 || options.sourcemapDir) {
      console.warn('Warning: source-map module not installed. Run: npm install source-map');
    }
    return new Map();
  }

  const sourcemaps = new Map();

  // Load individual sourcemap files
  for (const smFile of options.sourcemapFiles) {
    try {
      const content = fs.readFileSync(smFile, 'utf8');
      const sm = JSON.parse(content);
      const consumer = await new SourceMapConsumer(sm);

      // Map by the generated file name
      const generatedFile = sm.file || path.basename(smFile, '.map');
      sourcemaps.set(generatedFile, consumer);

      if (options.verbose) {
        console.log(`Loaded sourcemap: ${smFile} → ${generatedFile}`);
      }
    } catch (err) {
      console.warn(`Warning: Could not load sourcemap ${smFile}: ${err.message}`);
    }
  }

  // Load sourcemaps from directory
  if (options.sourcemapDir) {
    try {
      const files = fs.readdirSync(options.sourcemapDir);
      for (const file of files) {
        if (file.endsWith('.map')) {
          const smPath = path.join(options.sourcemapDir, file);
          try {
            const content = fs.readFileSync(smPath, 'utf8');
            const sm = JSON.parse(content);
            const consumer = await new SourceMapConsumer(sm);

            const generatedFile = sm.file || file.replace('.map', '');
            sourcemaps.set(generatedFile, consumer);

            if (options.verbose) {
              console.log(`Loaded sourcemap: ${smPath} → ${generatedFile}`);
            }
          } catch (err) {
            // Skip invalid sourcemaps
          }
        }
      }
    } catch (err) {
      console.warn(`Warning: Could not read sourcemap directory: ${err.message}`);
    }
  }

  return sourcemaps;
}

// Resolve a minified location to original source
function resolveSourceLocation(sourcemaps, url, line, column) {
  if (!url || !line) return null;

  // Extract filename from URL
  let fileName;
  try {
    const parsed = new URL(url);
    fileName = parsed.pathname.split('/').pop();
  } catch {
    fileName = url.split('/').pop();
  }

  // Try to find matching sourcemap - check multiple matching strategies
  let consumer = sourcemaps.get(fileName);

  // If not found, try matching the filename against the end of sourcemap keys
  // (handles cases like sourcemap file: "dashboard/index-xxx.js" vs fileName: "index-xxx.js")
  if (!consumer) {
    for (const [key, sm] of sourcemaps) {
      if (key.endsWith(fileName) || key.endsWith('/' + fileName)) {
        consumer = sm;
        break;
      }
    }
  }

  if (!consumer) return null;

  try {
    const original = consumer.originalPositionFor({
      line: parseInt(line),
      column: parseInt(column) || 0,
    });

    if (original.source) {
      return {
        originalFile: original.source,
        originalLine: original.line,
        originalColumn: original.column,
        originalName: original.name,
      };
    }
  } catch (err) {
    // Resolution failed
  }

  return null;
}

// Enhance compressed trace with sourcemap resolution
function enhanceWithSourcemaps(compressed, sourcemaps) {
  if (sourcemaps.size === 0) return compressed;

  // Helper to enhance an item with source location
  const enhance = (item) => {
    if (!item) return item;

    // Check for URL and line number in various places
    const url = item.url || item.context?.[0]?.url;
    const line = item.lineNumber || item.context?.[0]?.lineNumber;
    const column = item.columnNumber || item.context?.[0]?.columnNumber;

    if (url && line) {
      const resolved = resolveSourceLocation(sourcemaps, url, line, column);
      if (resolved) {
        item._originalSource = resolved;
      }
    }

    // Recurse into context
    if (item.context && Array.isArray(item.context)) {
      item.context = item.context.map(ctx => {
        if (ctx && ctx.url && ctx.lineNumber) {
          const resolved = resolveSourceLocation(sourcemaps, ctx.url, ctx.lineNumber, ctx.columnNumber);
          if (resolved) {
            ctx._originalSource = resolved;
          }
        }
        return ctx;
      });
    }

    return item;
  };

  // Enhance various sections
  if (compressed.topFunctionsBySelfTime) {
    compressed.topFunctionsBySelfTime = compressed.topFunctionsBySelfTime.map(enhance);
  }
  if (compressed.topFunctionsByTotalTime) {
    compressed.topFunctionsByTotalTime = compressed.topFunctionsByTotalTime.map(enhance);
  }
  if (compressed.eventTimeline) {
    compressed.eventTimeline = compressed.eventTimeline.map(enhance);
  }
  if (compressed.detailedFunctionCalls) {
    compressed.detailedFunctionCalls = compressed.detailedFunctionCalls.map(enhance);
  }
  if (compressed.longTasks) {
    compressed.longTasks = compressed.longTasks.map(enhance);
  }

  // Enhance CPU profiler functions
  if (compressed.cpuProfilerSamples?.topFunctions) {
    compressed.cpuProfilerSamples.topFunctions = compressed.cpuProfilerSamples.topFunctions.map(fn => {
      // Parse function string like "name (file.js:123)"
      const match = fn.function?.match(/^(.+) \(([^:]+):(\d+)\)$/);
      if (match) {
        const [, name, file, line] = match;
        // Try to find sourcemap for this file
        for (const [key, consumer] of sourcemaps) {
          if (file.includes(key) || key.includes(file.replace('.js', ''))) {
            const resolved = resolveSourceLocation(sourcemaps, file, line, 0);
            if (resolved) {
              fn._originalSource = resolved;
              fn.function = `${name} (${resolved.originalFile}:${resolved.originalLine})`;
            }
            break;
          }
        }
      }
      return fn;
    });
  }

  return compressed;
}

// Compress the trace using the compress-flamegraph tool
function compressTrace(inputFile, tier, verbose) {
  const compressorPath = path.join(__dirname, 'compress-flamegraph.js');

  // Run the compressor
  const outputFile = inputFile.replace('.json', `-${tier}.json`);

  try {
    const cmd = `node "${compressorPath}" "${inputFile}" -t ${tier}${verbose ? ' -v' : ''}`;
    execSync(cmd, { stdio: verbose ? 'inherit' : 'pipe' });

    // Read the compressed output
    const content = fs.readFileSync(outputFile, 'utf8');
    return JSON.parse(content);
  } catch (err) {
    console.error('Error compressing trace:', err.message);
    process.exit(1);
  }
}

// Format the compressed trace for the prompt
function formatTraceForPrompt(compressed) {
  // Create a cleaner JSON representation
  const formatted = JSON.stringify(compressed, null, 2);

  // Add section headers for readability
  let output = '```json\n' + formatted + '\n```\n';

  // Add a human-readable summary at the top
  const summary = [];
  summary.push('### Quick Reference\n');

  if (compressed.performanceIssues?.length > 0) {
    summary.push('**Detected Issues:**');
    for (const issue of compressed.performanceIssues) {
      summary.push(`- [${issue.severity.toUpperCase()}] ${issue.type}: ${issue.description}`);
    }
    summary.push('');
  }

  if (compressed.summary) {
    summary.push('**Time Breakdown:**');
    summary.push(`- Total: ${compressed.summary.totalEventTimeMs}ms`);
    summary.push(`- Scripting: ${compressed.summary.topLevelStats.scriptingPercent}`);
    summary.push(`- Rendering: ${compressed.summary.topLevelStats.renderingPercent}`);
    summary.push('');
  }

  if (compressed.topFunctionsBySelfTime?.slice(0, 5)) {
    summary.push('**Top 5 Slow Functions:**');
    for (const fn of compressed.topFunctionsBySelfTime.slice(0, 5)) {
      const source = fn._originalSource
        ? ` → ${fn._originalSource.originalFile}:${fn._originalSource.originalLine}`
        : '';
      summary.push(`- ${fn.name}: ${fn.totalTimeMs}ms (${fn.callCount} calls)${source}`);
    }
    summary.push('');
  }

  return summary.join('\n') + '\n' + output;
}

// Run Claude Code with the prompt
function runClaude(promptFile) {
  console.log('\nLaunching Claude Code for analysis...\n');

  // Read the prompt file
  const prompt = fs.readFileSync(promptFile, 'utf8');

  // Create a temporary file with just the trace data for Claude to read
  const tempFile = promptFile.replace('.md', '-data.json');

  // Use Claude Code CLI
  try {
    // Check if claude is available
    execSync('which claude', { stdio: 'pipe' });

    // Run claude with the prompt
    const claude = spawn('claude', [], {
      stdio: ['pipe', 'inherit', 'inherit'],
    });

    claude.stdin.write(prompt);
    claude.stdin.end();

    claude.on('close', (code) => {
      process.exit(code);
    });
  } catch (err) {
    console.error('Claude Code CLI not found. Please install it or use the output file manually.');
    console.log(`\nAnalysis prompt saved to: ${promptFile}`);
    console.log('You can paste this into Claude manually.');
    process.exit(1);
  }
}

// Main function
async function main() {
  const options = parseArgs();

  console.log('Chrome Trace AI Analyzer');
  console.log('========================\n');

  // Step 1: Load sourcemaps
  console.log('Loading sourcemaps...');
  const sourcemaps = await loadSourcemaps(options);
  console.log(`Loaded ${sourcemaps.size} sourcemap(s)`);

  // Step 2: Compress the trace
  console.log(`\nCompressing trace with '${options.tier}' tier...`);
  let compressed = compressTrace(options.inputFile, options.tier, options.verbose);

  // Step 3: Enhance with sourcemap resolution
  if (sourcemaps.size > 0) {
    console.log('Resolving source locations...');
    compressed = enhanceWithSourcemaps(compressed, sourcemaps);
  }

  // Step 4: Build the analysis prompt
  console.log('Building analysis prompt...');
  const traceContent = formatTraceForPrompt(compressed);
  const fullPrompt = ANALYSIS_PROMPT + traceContent;

  // Step 5: Output or run
  if (options.outputFile) {
    fs.writeFileSync(options.outputFile, fullPrompt);
    const size = (Buffer.byteLength(fullPrompt) / 1024).toFixed(1);
    console.log(`\nAnalysis prompt saved to: ${options.outputFile} (${size} KB)`);
  }

  if (options.runClaude) {
    // Save prompt first if not already saved
    const promptFile = options.outputFile || options.inputFile.replace('.json', '-analysis-prompt.md');
    if (!options.outputFile) {
      fs.writeFileSync(promptFile, fullPrompt);
    }
    runClaude(promptFile);
  } else {
    console.log('\nNext steps:');
    console.log('  1. Open the prompt file and copy its contents');
    console.log('  2. Paste into Claude for analysis');
    console.log('  Or run with --run flag to invoke Claude directly');
  }

  // Cleanup sourcemap consumers
  for (const consumer of sourcemaps.values()) {
    if (consumer.destroy) consumer.destroy();
  }
}

main().catch(err => {
  console.error('Fatal error:', err);
  process.exit(1);
});
