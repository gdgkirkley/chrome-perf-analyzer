#!/usr/bin/env node

/**
 * Chrome Trace Flamegraph Compressor
 *
 * Compresses Chrome Performance trace files for AI analysis.
 *
 * Compression Tiers:
 *   - summary:    ~50KB  - Quick health check, high-level stats
 *   - diagnostic: ~500KB - Root cause analysis with event details, CPU samples, timeline
 *   - full:       ~5MB+  - All significant events preserved
 *
 * Usage: node compress-flamegraph.js <trace.json> [options]
 */

const fs = require('fs');
const path = require('path');

// Tier configurations
const TIERS = {
  summary: {
    minDurationMs: 1,
    longTaskThresholdMs: 50,
    topN: 50,
    includeEventTimeline: false,
    includeProfilerSamples: false,
    includeFullUrls: false,
    includeSourceLocations: false,
    maxEventsPerType: 10,
  },
  diagnostic: {
    minDurationMs: 0.5,
    longTaskThresholdMs: 10,
    topN: 100,
    includeEventTimeline: true,
    includeProfilerSamples: true,
    includeFullUrls: true,
    includeSourceLocations: true,
    maxEventsPerType: 50,
  },
  full: {
    minDurationMs: 0.1,
    longTaskThresholdMs: 5,
    topN: 500,
    includeEventTimeline: true,
    includeProfilerSamples: true,
    includeFullUrls: true,
    includeSourceLocations: true,
    maxEventsPerType: 200,
  },
};

// Categories to focus on for performance analysis
const IMPORTANT_CATEGORIES = [
  'devtools.timeline',
  'v8',
  'v8.execute',
  'blink',
  'blink.user_timing',
  'disabled-by-default-devtools.timeline',
  'disabled-by-default-devtools.timeline.frame',
  'disabled-by-default-v8.cpu_profiler',
  'loading',
  'painting',
  'rendering',
];

// Parse command line arguments
function parseArgs() {
  const args = process.argv.slice(2);
  const options = {
    inputFile: null,
    outputFile: null,
    tier: 'diagnostic', // Default to diagnostic for better analysis
    format: 'json',
    verbose: false,
  };

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--tier' || arg === '-t') {
      const tier = args[++i];
      if (!TIERS[tier]) {
        console.error(`Error: Invalid tier '${tier}'. Use: summary, diagnostic, or full`);
        process.exit(1);
      }
      options.tier = tier;
    } else if (arg === '--output' || arg === '-o') {
      options.outputFile = args[++i];
    } else if (arg === '--format' || arg === '-f') {
      options.format = args[++i];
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

  // Merge tier config
  options.config = TIERS[options.tier];

  if (!options.outputFile) {
    const baseName = path.basename(options.inputFile, '.json');
    options.outputFile = path.join(
      path.dirname(options.inputFile),
      `${baseName}-${options.tier}.${options.format === 'json' ? 'json' : 'md'}`
    );
  }

  return options;
}

function printHelp() {
  console.log(`
Chrome Trace Flamegraph Compressor

Compresses Chrome Performance trace files for AI analysis.

Usage: node compress-flamegraph.js <trace.json> [options]

Options:
  -t, --tier <level>    Compression tier (default: diagnostic)
                          summary:    ~50KB  Quick health check
                          diagnostic: ~500KB Root cause analysis (recommended)
                          full:       ~5MB+  Maximum detail

  -o, --output <file>   Output file path
  -f, --format <fmt>    Output format: 'json' or 'text' (default: json)
  -v, --verbose         Show processing progress
  -h, --help            Show this help message

Examples:
  compress-flamegraph trace.json                    # Default diagnostic tier
  compress-flamegraph trace.json -t summary         # Quick summary
  compress-flamegraph trace.json -t diagnostic      # For debugging (recommended)
  compress-flamegraph trace.json -t full            # Maximum detail

Tier Comparison:
  ┌────────────┬─────────┬────────────────────────────────────────┐
  │ Tier       │ Size    │ Best For                               │
  ├────────────┼─────────┼────────────────────────────────────────┤
  │ summary    │ ~50KB   │ "Is it fixed?" checks, sharing         │
  │ diagnostic │ ~500KB  │ Root cause analysis, debugging         │
  │ full       │ ~5MB+   │ Deep investigation, all details        │
  └────────────┴─────────┴────────────────────────────────────────┘
`);
}

// Main processing function
function processTrace(traceData, options) {
  const events = Array.isArray(traceData) ? traceData : traceData.traceEvents || [];
  const config = options.config;

  if (options.verbose) {
    console.log(`Processing ${events.length} trace events with '${options.tier}' tier...`);
  }

  // Extract metadata
  const metadata = extractMetadata(traceData, events);

  // Filter events based on tier
  const filteredEvents = filterEvents(events, config);

  if (options.verbose) {
    console.log(`Filtered to ${filteredEvents.length} relevant events`);
  }

  // Build function statistics
  const functionStats = buildFunctionStats(filteredEvents, config);

  // Build call tree
  const callTree = buildCallTree(filteredEvents, config);

  // Extract CPU profiler samples if diagnostic/full tier
  const profilerSamples = config.includeProfilerSamples
    ? extractProfilerSamples(events)
    : null;

  // Build event timeline if diagnostic/full tier
  const eventTimeline = config.includeEventTimeline
    ? buildEventTimeline(filteredEvents, config)
    : null;

  // Extract detailed function calls with source locations
  const detailedFunctionCalls = config.includeSourceLocations
    ? extractDetailedFunctionCalls(events, config)
    : null;

  // Identify performance issues
  const issues = identifyPerformanceIssues(events, filteredEvents, functionStats, config);

  // Build the compressed output
  const compressed = {
    _compressorInfo: {
      tier: options.tier,
      tierDescription: getTierDescription(options.tier),
      originalFile: path.basename(options.inputFile),
      originalEventCount: events.length,
      processedEventCount: filteredEvents.length,
      generatedAt: new Date().toISOString(),
    },
    metadata,
    summary: buildSummary(filteredEvents, functionStats),
    performanceIssues: issues,
    topFunctionsBySelfTime: getTopFunctions(functionStats, 'selfTime', config.topN),
    topFunctionsByTotalTime: getTopFunctions(functionStats, 'totalTime', config.topN),
    longTasks: getLongTasks(filteredEvents, config),
    categoryBreakdown: getCategoryBreakdown(filteredEvents),
    callTreeSummary: summarizeCallTree(callTree, config.topN),
    frameAnalysis: analyzeFrames(filteredEvents),
    networkRequests: extractNetworkRequests(events, config),
  };

  // Add diagnostic-tier data
  if (config.includeEventTimeline && eventTimeline) {
    compressed.eventTimeline = eventTimeline;
  }
  if (config.includeProfilerSamples && profilerSamples) {
    compressed.cpuProfilerSamples = profilerSamples;
  }
  if (config.includeSourceLocations && detailedFunctionCalls) {
    compressed.detailedFunctionCalls = detailedFunctionCalls;
  }

  return compressed;
}

function getTierDescription(tier) {
  const descriptions = {
    summary: 'Quick health check - stats only, no event details',
    diagnostic: 'Root cause analysis - includes event timeline, CPU samples, source locations',
    full: 'Maximum detail - all significant events preserved',
  };
  return descriptions[tier];
}

function extractMetadata(traceData, events) {
  const metadata = {
    threads: [],
  };

  // Find metadata events
  for (const event of events) {
    if (event.cat === '__metadata' || event.ph === 'M') {
      if (event.name === 'process_name') {
        metadata.processName = event.args?.name;
      } else if (event.name === 'thread_name' && event.args?.name) {
        if (!metadata.threads.includes(event.args.name)) {
          metadata.threads.push(event.args.name);
        }
      }
    }
  }

  // Calculate trace duration
  let minTs = Infinity, maxTs = -Infinity;
  for (const event of events) {
    if (event.ts) {
      minTs = Math.min(minTs, event.ts);
      maxTs = Math.max(maxTs, event.ts + (event.dur || 0));
    }
  }

  if (minTs !== Infinity) {
    metadata.traceDurationMs = ((maxTs - minTs) / 1000).toFixed(2);
    metadata.traceStartTs = minTs;
  }

  return metadata;
}

function filterEvents(events, config) {
  const minDurationUs = config.minDurationMs * 1000;

  return events.filter(event => {
    // Filter out metadata-only events
    if (event.ph === 'M') return false;

    // Keep events with duration above threshold
    if (event.dur && event.dur < minDurationUs) {
      return false;
    }

    // Keep important categories
    const cat = event.cat || '';
    const isImportant = IMPORTANT_CATEGORIES.some(c => cat.includes(c));

    // Also keep events with significant duration regardless of category
    const hasSignificantDuration = event.dur && event.dur > minDurationUs * 10;

    return isImportant || hasSignificantDuration;
  });
}

function buildFunctionStats(events, config) {
  const stats = new Map();

  for (const event of events) {
    const name = getFunctionName(event);
    if (!name) continue;

    const duration = (event.dur || 0) / 1000;

    if (!stats.has(name)) {
      stats.set(name, {
        name,
        count: 0,
        totalTime: 0,
        selfTime: 0,
        minTime: Infinity,
        maxTime: 0,
        category: event.cat,
        samples: [],
      });
    }

    const stat = stats.get(name);
    stat.count++;
    stat.totalTime += duration;
    stat.minTime = Math.min(stat.minTime, duration);
    stat.maxTime = Math.max(stat.maxTime, duration);

    // Store samples for context
    if (stat.samples.length < 5 && event.args) {
      const sample = summarizeArgs(event.args, config);
      if (sample) stat.samples.push(sample);
    }
  }

  // Calculate derived stats
  for (const stat of stats.values()) {
    stat.selfTime = stat.totalTime;
    stat.avgTime = stat.totalTime / stat.count;
    if (stat.minTime === Infinity) stat.minTime = 0;
  }

  return stats;
}

function getFunctionName(event) {
  if (event.name === 'FunctionCall' && event.args?.data?.functionName) {
    return event.args.data.functionName;
  }
  if (event.name === 'EvaluateScript' && event.args?.data?.url) {
    return `EvaluateScript: ${extractFileName(event.args.data.url)}`;
  }
  if (event.name === 'v8.compile' && event.args?.fileName) {
    return `Compile: ${extractFileName(event.args.fileName)}`;
  }
  if (event.args?.data?.functionName) {
    return event.args.data.functionName;
  }
  return event.name;
}

function extractFileName(url) {
  if (!url) return 'unknown';
  try {
    const parsed = new URL(url);
    return parsed.pathname.split('/').pop() || parsed.pathname;
  } catch {
    return url.split('/').pop() || url;
  }
}

function summarizeArgs(args, config) {
  const summary = {};

  for (const [key, value] of Object.entries(args)) {
    if (key === 'data' && typeof value === 'object') {
      if (config.includeFullUrls && value.url) {
        summary.url = value.url;
      } else if (value.url) {
        summary.url = extractFileName(value.url);
      }
      if (value.functionName) summary.functionName = value.functionName;
      if (config.includeSourceLocations) {
        if (value.lineNumber) summary.lineNumber = value.lineNumber;
        if (value.columnNumber) summary.columnNumber = value.columnNumber;
        if (value.scriptId) summary.scriptId = value.scriptId;
      }
      if (value.type) summary.type = value.type;
    } else if (key === 'type') {
      summary.type = value;
    } else if (typeof value === 'string' && value.length < 200) {
      summary[key] = value;
    } else if (typeof value === 'number') {
      summary[key] = value;
    }
  }

  return Object.keys(summary).length > 0 ? summary : null;
}

function buildCallTree(events, config) {
  const sorted = [...events].sort((a, b) => (a.ts || 0) - (b.ts || 0));
  const root = { name: 'root', children: [], totalTime: 0 };
  const stack = [root];

  for (const event of sorted) {
    if (!event.ts || !event.dur) continue;

    const name = getFunctionName(event);
    const duration = event.dur / 1000;
    const endTs = event.ts + event.dur;

    while (stack.length > 1) {
      const parent = stack[stack.length - 1];
      if (parent.endTs && parent.endTs < event.ts) {
        stack.pop();
      } else {
        break;
      }
    }

    const node = {
      name,
      totalTime: duration,
      selfTime: duration,
      children: [],
      endTs,
      category: event.cat,
    };

    const parent = stack[stack.length - 1];
    parent.children.push(node);

    if (duration > config.minDurationMs) {
      stack.push(node);
    }
  }

  return root;
}

// NEW: Extract CPU profiler samples (ProfileChunk events)
function extractProfilerSamples(events) {
  const profileChunks = events.filter(e => e.name === 'ProfileChunk');

  if (profileChunks.length === 0) {
    return { message: 'No CPU profiler samples found' };
  }

  // Build cumulative node map across ALL chunks first
  // (nodes defined in earlier chunks may be referenced by samples in later chunks)
  const nodeMap = new Map();

  for (const chunk of profileChunks) {
    const cpuProfile = chunk.args?.data?.cpuProfile;
    if (!cpuProfile) continue;

    const nodes = cpuProfile.nodes || [];
    for (const node of nodes) {
      const callFrame = node.callFrame || {};
      const name = callFrame.functionName || '(anonymous)';
      const url = callFrame.url ? extractFileName(callFrame.url) : '';
      const line = callFrame.lineNumber;

      // Create descriptive name
      let fullName;
      if (name === '(anonymous)' && url) {
        fullName = `(anonymous) (${url}:${line})`;
      } else if (url) {
        fullName = `${name} (${url}:${line})`;
      } else {
        fullName = name;
      }

      nodeMap.set(node.id, { name: fullName, parent: node.parent });
    }
  }

  // Now count samples, resolving node IDs to function names
  const functionCounts = new Map();
  let totalSamples = 0;
  let unresolvedCount = 0;

  for (const chunk of profileChunks) {
    const cpuProfile = chunk.args?.data?.cpuProfile;
    if (!cpuProfile) continue;

    const samples = cpuProfile.samples || [];

    for (const sampleId of samples) {
      totalSamples++;
      const nodeInfo = nodeMap.get(sampleId);

      if (nodeInfo) {
        functionCounts.set(nodeInfo.name, (functionCounts.get(nodeInfo.name) || 0) + 1);
      } else {
        unresolvedCount++;
      }
    }
  }

  // Sort by count and get top functions
  const topFunctions = [...functionCounts.entries()]
    .filter(([name]) => name !== '(idle)' && name !== '(program)' && name !== '(root)')
    .sort((a, b) => b[1] - a[1])
    .slice(0, 100)
    .map(([name, count]) => ({
      function: name,
      samples: count,
      percentage: ((count / totalSamples) * 100).toFixed(2) + '%',
    }));

  return {
    totalSamples,
    profileChunkCount: profileChunks.length,
    unresolvedSamples: unresolvedCount,
    topFunctions,
  };
}

// NEW: Build event timeline for debugging
function buildEventTimeline(events, config) {
  // Focus on user-initiated events and their consequences
  const timelineEvents = events
    .filter(e => {
      const name = e.name || '';
      const dur = e.dur || 0;

      // Include EventDispatch (user interactions)
      if (name === 'EventDispatch') return true;

      // Include long-running events
      if (dur > config.longTaskThresholdMs * 1000) return true;

      // Include FunctionCalls over threshold
      if (name === 'FunctionCall' && dur > config.longTaskThresholdMs * 1000) return true;

      // Include XHR/Fetch
      if (name === 'XHRLoad' || name === 'XHRReadyStateChange') return true;

      // Include significant script evaluation
      if (name === 'EvaluateScript' && dur > 10000) return true;

      return false;
    })
    .sort((a, b) => (a.ts || 0) - (b.ts || 0))
    .slice(0, config.maxEventsPerType * 5);

  return timelineEvents.map(e => {
    const entry = {
      name: e.name,
      durationMs: ((e.dur || 0) / 1000).toFixed(2),
      timestamp: e.ts,
    };

    // Add event type for EventDispatch
    if (e.name === 'EventDispatch' && e.args?.data?.type) {
      entry.eventType = e.args.data.type;
    }

    // Add source location if available
    if (e.args?.data) {
      const data = e.args.data;
      if (data.functionName) entry.functionName = data.functionName;
      if (data.url) entry.url = config.includeFullUrls ? data.url : extractFileName(data.url);
      if (data.lineNumber) entry.lineNumber = data.lineNumber;
    }

    return entry;
  });
}

// NEW: Extract detailed function calls with source locations
function extractDetailedFunctionCalls(events, config) {
  const functionCalls = events
    .filter(e => {
      const name = e.name || '';
      const dur = e.dur || 0;

      // Include FunctionCall events over threshold
      if (name === 'FunctionCall' && dur > config.longTaskThresholdMs * 1000) return true;

      // Include other significant scripting events
      if ((name.includes('v8.') || name.includes('Script')) && dur > config.longTaskThresholdMs * 1000) {
        return true;
      }

      return false;
    })
    .sort((a, b) => (b.dur || 0) - (a.dur || 0))
    .slice(0, config.maxEventsPerType);

  return functionCalls.map(e => {
    const data = e.args?.data || {};
    return {
      name: e.name,
      functionName: data.functionName || getFunctionName(e),
      durationMs: ((e.dur || 0) / 1000).toFixed(2),
      url: config.includeFullUrls ? data.url : (data.url ? extractFileName(data.url) : null),
      lineNumber: data.lineNumber || null,
      columnNumber: data.columnNumber || null,
      timestamp: e.ts,
      category: e.cat,
    };
  });
}

function identifyPerformanceIssues(allEvents, filteredEvents, functionStats, config) {
  const issues = [];

  // Find long tasks (>50ms blocks main thread)
  const longTasks = allEvents.filter(e =>
    e.name === 'RunTask' && e.dur && e.dur > 50000
  );
  if (longTasks.length > 0) {
    const longestTasks = longTasks
      .sort((a, b) => (b.dur || 0) - (a.dur || 0))
      .slice(0, 5)
      .map(t => ({ durationMs: ((t.dur || 0) / 1000).toFixed(2), timestamp: t.ts }));

    issues.push({
      type: 'LONG_TASKS',
      severity: 'high',
      count: longTasks.length,
      description: `${longTasks.length} tasks exceeded 50ms, blocking the main thread`,
      longestTasks,
      recommendation: 'Break up long tasks using requestIdleCallback, setTimeout, or Web Workers',
    });
  }

  // Find forced reflows (Layout after style recalc)
  const layoutEvents = allEvents.filter(e => e.name === 'Layout');
  const recalcEvents = allEvents.filter(e => e.name === 'UpdateLayoutTree' || e.name === 'RecalculateStyles');
  if (layoutEvents.length > 10 && recalcEvents.length > 10) {
    issues.push({
      type: 'LAYOUT_THRASHING',
      severity: 'medium',
      layoutCount: layoutEvents.length,
      recalcCount: recalcEvents.length,
      description: `${layoutEvents.length} layout operations detected, possible layout thrashing`,
      recommendation: 'Batch DOM reads and writes, avoid reading layout properties in loops',
    });
  }

  // Find expensive scripts with more detail
  const expensiveScripts = [...functionStats.values()]
    .filter(s => s.totalTime > 100)
    .sort((a, b) => b.totalTime - a.totalTime)
    .slice(0, 10);

  if (expensiveScripts.length > 0) {
    issues.push({
      type: 'EXPENSIVE_SCRIPTS',
      severity: 'high',
      items: expensiveScripts.map(s => ({
        name: s.name,
        totalTimeMs: s.totalTime.toFixed(2),
        avgTimeMs: s.avgTime.toFixed(2),
        maxTimeMs: s.maxTime.toFixed(2),
        callCount: s.count,
        category: s.category,
        ...(s.samples.length > 0 ? { context: s.samples.slice(0, 2) } : {}),
      })),
      description: `${expensiveScripts.length} functions each took >100ms total`,
      recommendation: 'Profile these functions individually, consider code splitting, memoization, or lazy loading',
    });
  }

  // Find GC pressure
  const gcEvents = allEvents.filter(e =>
    e.name?.includes('GC') || e.name?.includes('MinorGC') || e.name?.includes('MajorGC')
  );
  const totalGcTime = gcEvents.reduce((sum, e) => sum + (e.dur || 0), 0) / 1000;
  if (totalGcTime > 100) {
    issues.push({
      type: 'GC_PRESSURE',
      severity: 'medium',
      totalTimeMs: totalGcTime.toFixed(2),
      count: gcEvents.length,
      description: `Garbage collection took ${totalGcTime.toFixed(0)}ms total`,
      recommendation: 'Reduce object allocations, reuse objects, avoid creating objects in hot loops',
    });
  }

  // Find slow event handlers
  const slowEventHandlers = allEvents
    .filter(e => e.name === 'EventDispatch' && e.dur && e.dur > 100000) // >100ms
    .sort((a, b) => (b.dur || 0) - (a.dur || 0))
    .slice(0, 10);

  if (slowEventHandlers.length > 0) {
    issues.push({
      type: 'SLOW_EVENT_HANDLERS',
      severity: 'high',
      count: slowEventHandlers.length,
      items: slowEventHandlers.map(e => ({
        eventType: e.args?.data?.type || 'unknown',
        durationMs: ((e.dur || 0) / 1000).toFixed(2),
        timestamp: e.ts,
      })),
      description: `${slowEventHandlers.length} event handlers took >100ms`,
      recommendation: 'Optimize event handlers, debounce expensive operations, move work off the main thread',
    });
  }

  return issues;
}

function buildSummary(events, functionStats) {
  const totalTime = events.reduce((sum, e) => sum + (e.dur || 0), 0) / 1000;

  const categories = {
    scripting: 0,
    rendering: 0,
    painting: 0,
    loading: 0,
    idle: 0,
    other: 0,
  };

  for (const event of events) {
    const dur = (event.dur || 0) / 1000;
    const cat = event.cat || '';
    const name = event.name || '';

    if (cat.includes('v8') || name.includes('Script') || name.includes('Function')) {
      categories.scripting += dur;
    } else if (name.includes('Layout') || name.includes('Recalculate') || name.includes('UpdateLayer')) {
      categories.rendering += dur;
    } else if (name.includes('Paint') || name.includes('Composite') || name.includes('Raster')) {
      categories.painting += dur;
    } else if (name.includes('Parse') || name.includes('Resource') || name.includes('Network')) {
      categories.loading += dur;
    } else {
      categories.other += dur;
    }
  }

  return {
    totalEventTimeMs: totalTime.toFixed(2),
    uniqueFunctions: functionStats.size,
    categoryBreakdown: Object.fromEntries(
      Object.entries(categories).map(([k, v]) => [k, v.toFixed(2) + 'ms'])
    ),
    topLevelStats: {
      scriptingPercent: totalTime > 0 ? ((categories.scripting / totalTime) * 100).toFixed(1) + '%' : '0%',
      renderingPercent: totalTime > 0 ? ((categories.rendering / totalTime) * 100).toFixed(1) + '%' : '0%',
      paintingPercent: totalTime > 0 ? ((categories.painting / totalTime) * 100).toFixed(1) + '%' : '0%',
    },
  };
}

function getTopFunctions(functionStats, sortBy, limit) {
  return [...functionStats.values()]
    .sort((a, b) => b[sortBy] - a[sortBy])
    .slice(0, limit)
    .map(s => ({
      name: s.name,
      totalTimeMs: s.totalTime.toFixed(2),
      selfTimeMs: s.selfTime.toFixed(2),
      avgTimeMs: s.avgTime.toFixed(2),
      maxTimeMs: s.maxTime.toFixed(2),
      callCount: s.count,
      category: s.category,
      ...(s.samples.filter(Boolean).length > 0 ? { context: s.samples.filter(Boolean) } : {}),
    }));
}

function getLongTasks(events, config) {
  return events
    .filter(e => e.dur && e.dur > config.longTaskThresholdMs * 1000)
    .sort((a, b) => (b.dur || 0) - (a.dur || 0))
    .slice(0, config.topN)
    .map(e => ({
      name: getFunctionName(e),
      durationMs: ((e.dur || 0) / 1000).toFixed(2),
      category: e.cat,
      timestamp: e.ts,
      ...(e.args?.data ? { data: summarizeArgs(e.args, config) } : {}),
    }));
}

function getCategoryBreakdown(events) {
  const breakdown = new Map();

  for (const event of events) {
    const cat = event.cat || 'uncategorized';
    if (!breakdown.has(cat)) {
      breakdown.set(cat, { count: 0, totalTimeMs: 0 });
    }
    const entry = breakdown.get(cat);
    entry.count++;
    entry.totalTimeMs += (event.dur || 0) / 1000;
  }

  return [...breakdown.entries()]
    .sort((a, b) => b[1].totalTimeMs - a[1].totalTimeMs)
    .slice(0, 30)
    .map(([cat, data]) => ({
      category: cat,
      eventCount: data.count,
      totalTimeMs: data.totalTimeMs.toFixed(2),
    }));
}

function summarizeCallTree(tree, limit) {
  const hotPaths = [];

  function traverse(node, path = [], depth = 0) {
    if (depth > 25) return;

    const currentPath = [...path, node.name];

    if (node.totalTime > 10) {
      hotPaths.push({
        path: currentPath.slice(1),
        totalTimeMs: node.totalTime.toFixed(2),
        depth,
      });
    }

    const sortedChildren = [...node.children].sort((a, b) => b.totalTime - a.totalTime);
    for (const child of sortedChildren.slice(0, 5)) {
      traverse(child, currentPath, depth + 1);
    }
  }

  traverse(tree);

  return hotPaths
    .sort((a, b) => parseFloat(b.totalTimeMs) - parseFloat(a.totalTimeMs))
    .slice(0, limit)
    .map(p => ({
      path: p.path.join(' > '),
      totalTimeMs: p.totalTimeMs,
    }));
}

function analyzeFrames(events) {
  const frames = events.filter(e =>
    e.name === 'DrawFrame' ||
    e.name === 'BeginFrame' ||
    e.name === 'Commit'
  );

  if (frames.length < 2) {
    return { message: 'Insufficient frame data for analysis' };
  }

  const frameTimes = [];
  const beginFrames = frames.filter(e => e.name === 'BeginFrame').sort((a, b) => a.ts - b.ts);

  for (let i = 1; i < beginFrames.length; i++) {
    const frameTime = (beginFrames[i].ts - beginFrames[i-1].ts) / 1000;
    frameTimes.push(frameTime);
  }

  if (frameTimes.length === 0) {
    return { message: 'Could not calculate frame times' };
  }

  const avgFrameTime = frameTimes.reduce((a, b) => a + b, 0) / frameTimes.length;
  const maxFrameTime = Math.max(...frameTimes);
  const minFrameTime = Math.min(...frameTimes);
  const fps = 1000 / avgFrameTime;

  const droppedFrames = frameTimes.filter(t => t > 16.67).length;
  const jankyFrames = frameTimes.filter(t => t > 50).length;

  return {
    frameCount: frameTimes.length,
    avgFrameTimeMs: avgFrameTime.toFixed(2),
    maxFrameTimeMs: maxFrameTime.toFixed(2),
    minFrameTimeMs: minFrameTime.toFixed(2),
    estimatedFps: fps.toFixed(1),
    droppedFrames,
    jankyFrames,
    smoothness: ((1 - droppedFrames / frameTimes.length) * 100).toFixed(1) + '%',
  };
}

function extractNetworkRequests(events, config) {
  const requests = events.filter(e =>
    e.name === 'ResourceSendRequest' ||
    e.name === 'ResourceReceiveResponse' ||
    e.name === 'ResourceFinish'
  );

  const requestMap = new Map();

  for (const event of requests) {
    const id = event.args?.data?.requestId;
    if (!id) continue;

    if (!requestMap.has(id)) {
      requestMap.set(id, {
        url: null,
        fullUrl: null,
        startTime: null,
        endTime: null,
        duration: null,
        method: null,
        mimeType: null,
      });
    }

    const req = requestMap.get(id);

    if (event.name === 'ResourceSendRequest') {
      req.fullUrl = event.args?.data?.url;
      req.url = config.includeFullUrls ? req.fullUrl : extractFileName(req.fullUrl);
      req.startTime = event.ts;
      req.method = event.args?.data?.requestMethod;
    } else if (event.name === 'ResourceReceiveResponse') {
      req.mimeType = event.args?.data?.mimeType;
    } else if (event.name === 'ResourceFinish') {
      req.endTime = event.ts;
      if (req.startTime) {
        req.duration = (req.endTime - req.startTime) / 1000;
      }
    }
  }

  return [...requestMap.values()]
    .filter(r => r.url && r.duration)
    .sort((a, b) => b.duration - a.duration)
    .slice(0, config.topN)
    .map(r => ({
      url: r.url,
      ...(config.includeFullUrls && r.fullUrl !== r.url ? { fullUrl: r.fullUrl } : {}),
      durationMs: r.duration.toFixed(2),
      method: r.method,
      mimeType: r.mimeType,
    }));
}

function formatAsText(compressed) {
  const lines = [];

  lines.push('# Chrome Performance Trace Analysis');
  lines.push(`Tier: ${compressed._compressorInfo.tier} - ${compressed._compressorInfo.tierDescription}`);
  lines.push('');

  lines.push('## Metadata');
  lines.push(`- Original file: ${compressed._compressorInfo.originalFile}`);
  lines.push(`- Original events: ${compressed._compressorInfo.originalEventCount}`);
  lines.push(`- Processed events: ${compressed._compressorInfo.processedEventCount}`);
  lines.push(`- Trace duration: ${compressed.metadata.traceDurationMs}ms`);
  lines.push('');

  lines.push('## Summary');
  lines.push(`- Total event time: ${compressed.summary.totalEventTimeMs}ms`);
  lines.push(`- Unique functions: ${compressed.summary.uniqueFunctions}`);
  lines.push(`- Scripting: ${compressed.summary.topLevelStats.scriptingPercent}`);
  lines.push(`- Rendering: ${compressed.summary.topLevelStats.renderingPercent}`);
  lines.push(`- Painting: ${compressed.summary.topLevelStats.paintingPercent}`);
  lines.push('');

  if (compressed.performanceIssues.length > 0) {
    lines.push('## Performance Issues');
    for (const issue of compressed.performanceIssues) {
      lines.push(`### ${issue.type} [${issue.severity.toUpperCase()}]`);
      lines.push(issue.description);
      lines.push(`**Recommendation:** ${issue.recommendation}`);
      if (issue.items) {
        for (const item of issue.items.slice(0, 5)) {
          const name = item.name || item.eventType || 'unknown';
          const time = item.totalTimeMs || item.durationMs;
          lines.push(`  - ${name}: ${time}ms`);
        }
      }
      lines.push('');
    }
  }

  lines.push('## Top Functions by Total Time');
  for (const fn of compressed.topFunctionsBySelfTime.slice(0, 20)) {
    lines.push(`- ${fn.name}: ${fn.totalTimeMs}ms total, ${fn.avgTimeMs}ms avg (${fn.callCount} calls)`);
  }
  lines.push('');

  if (compressed.eventTimeline && compressed.eventTimeline.length > 0) {
    lines.push('## Event Timeline (chronological)');
    for (const event of compressed.eventTimeline.slice(0, 30)) {
      const type = event.eventType ? ` [${event.eventType}]` : '';
      const loc = event.url ? ` @ ${event.url}:${event.lineNumber || '?'}` : '';
      lines.push(`- ${event.name}${type}: ${event.durationMs}ms${loc}`);
    }
    lines.push('');
  }

  if (compressed.cpuProfilerSamples && compressed.cpuProfilerSamples.topFunctions) {
    lines.push('## CPU Profiler Hot Functions');
    for (const fn of compressed.cpuProfilerSamples.topFunctions.slice(0, 20)) {
      lines.push(`- ${fn.function}: ${fn.percentage} (${fn.samples} samples)`);
    }
    lines.push('');
  }

  if (compressed.networkRequests.length > 0) {
    lines.push('## Network Requests (slowest first)');
    for (const req of compressed.networkRequests.slice(0, 15)) {
      lines.push(`- ${req.url}: ${req.durationMs}ms`);
    }
    lines.push('');
  }

  if (compressed.frameAnalysis.frameCount) {
    lines.push('## Frame Analysis');
    lines.push(`- Frame count: ${compressed.frameAnalysis.frameCount}`);
    lines.push(`- Estimated FPS: ${compressed.frameAnalysis.estimatedFps}`);
    lines.push(`- Smoothness: ${compressed.frameAnalysis.smoothness}`);
    lines.push(`- Dropped frames: ${compressed.frameAnalysis.droppedFrames}`);
    lines.push(`- Janky frames (>50ms): ${compressed.frameAnalysis.jankyFrames}`);
  }

  return lines.join('\n');
}

// Main execution
async function main() {
  const options = parseArgs();

  console.log(`Reading ${options.inputFile}...`);

  let traceData;
  try {
    const content = fs.readFileSync(options.inputFile, 'utf8');
    traceData = JSON.parse(content);
  } catch (err) {
    console.error(`Error reading file: ${err.message}`);
    process.exit(1);
  }

  console.log(`Processing with '${options.tier}' tier...`);
  const compressed = processTrace(traceData, options);

  let output;
  if (options.format === 'text') {
    output = formatAsText(compressed);
  } else {
    output = JSON.stringify(compressed, null, 2);
  }

  fs.writeFileSync(options.outputFile, output);

  const inputSize = fs.statSync(options.inputFile).size;
  const outputSize = Buffer.byteLength(output);

  console.log(`
Compression complete!
  Tier:   ${options.tier}
  Input:  ${(inputSize / 1024 / 1024).toFixed(2)} MB
  Output: ${(outputSize / 1024).toFixed(2)} KB (${((1 - outputSize / inputSize) * 100).toFixed(1)}% reduction)
  File:   ${options.outputFile}

Performance issues found: ${compressed.performanceIssues.length}
${compressed.performanceIssues.map(i => `  - [${i.severity.toUpperCase()}] ${i.type}: ${i.description}`).join('\n')}

${options.tier === 'summary' ? 'TIP: Use -t diagnostic for more detail to debug issues.' : ''}
`);
}

main().catch(err => {
  console.error('Fatal error:', err);
  process.exit(1);
});
