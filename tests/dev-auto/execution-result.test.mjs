import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyExecution } from '../../tools/dev-auto/execution-result.mjs';

const start = () => ({ type: 'step_start' });
const finish = () => ({ type: 'step_finish' });
const text = (value = 'OK') => ({ type: 'text', text: value });
const retry = () => ({ type: 'retry' });
const error = () => ({ type: 'error' });

function completedEvents() {
  return [start(), text(), finish()];
}

function makeEvidence(overrides = {}) {
  return {
    exitCode: 0,
    sessionOutcome: 'succeeded',
    events: completedEvents(),
    timedOut: false,
    clientDisconnected: false,
    ...overrides,
  };
}

function without(object, key) {
  const copy = { ...object };
  delete copy[key];
  return copy;
}

function expected(status, { retryObserved = false, interrupted = false } = {}) {
  return {
    status,
    retryObserved,
    interrupted,
    requiresReview: status !== 'success',
  };
}

test('1. successful execution', () => {
  const result = classifyExecution(makeEvidence());
  assert.deepEqual(result, expected('success'));
  assert.deepEqual(Object.keys(result).sort(), [
    'interrupted',
    'requiresReview',
    'retryObserved',
    'status',
  ]);
});

test('2. successful execution without text', () => {
  const evidence = makeEvidence({ events: [start(), finish()] });
  assert.deepEqual(classifyExecution(evidence), expected('success'));
});

test('3. multiple completed steps', () => {
  const evidence = makeEvidence({
    events: [
      start(),
      text('first'),
      finish(),
      start(),
      text('second'),
      finish(),
    ],
  });
  assert.deepEqual(classifyExecution(evidence), expected('success'));
});

test('4. provider failure', () => {
  const evidence = makeEvidence({
    exitCode: 1,
    sessionOutcome: 'failed',
    events: [start(), error(), finish()],
  });
  assert.deepEqual(classifyExecution(evidence), expected('failure'));
});

test('5. retry without terminal completion', () => {
  const evidence = makeEvidence({
    exitCode: null,
    sessionOutcome: null,
    events: [start(), retry()],
  });
  assert.deepEqual(
    classifyExecution(evidence),
    expected('retry', { retryObserved: true }),
  );
});

test('6. retry followed by success', () => {
  const evidence = makeEvidence({
    events: [retry(), start(), text(), finish()],
  });
  assert.deepEqual(
    classifyExecution(evidence),
    expected('retry', { retryObserved: true }),
  );
});

test('7. intentional interruption', () => {
  const evidence = makeEvidence({
    exitCode: 130,
    sessionOutcome: 'interrupted',
    events: [start(), error(), finish()],
  });
  assert.deepEqual(
    classifyExecution(evidence),
    expected('interrupted', { interrupted: true }),
  );
});

test('8. retry followed by interruption', () => {
  const evidence = makeEvidence({
    exitCode: 130,
    sessionOutcome: 'interrupted',
    events: [retry(), start(), error(), finish()],
  });
  assert.deepEqual(
    classifyExecution(evidence),
    expected('interrupted', {
      retryObserved: true,
      interrupted: true,
    }),
  );
});

test('9. timeout', () => {
  const evidence = makeEvidence({
    exitCode: 1,
    sessionOutcome: 'failed',
    events: [start()],
    timedOut: true,
  });
  assert.deepEqual(classifyExecution(evidence), expected('timeout'));
});

test('10. timeout followed by interruption', () => {
  const evidence = makeEvidence({
    exitCode: 1,
    sessionOutcome: 'interrupted',
    events: [start(), error(), finish()],
    timedOut: true,
  });
  assert.deepEqual(
    classifyExecution(evidence),
    expected('timeout', { interrupted: true }),
  );
});

test('11. client disconnection', () => {
  const evidence = makeEvidence({
    exitCode: null,
    sessionOutcome: 'running',
    events: [start()],
    clientDisconnected: true,
  });
  assert.deepEqual(classifyExecution(evidence), expected('disconnected'));
});

test('12. disconnection followed by interruption', () => {
  const evidence = makeEvidence({
    exitCode: 1,
    sessionOutcome: 'interrupted',
    events: [start(), error(), finish()],
    clientDisconnected: true,
  });
  assert.deepEqual(
    classifyExecution(evidence),
    expected('disconnected', { interrupted: true }),
  );
});

test('13. missing exit code', () => {
  assert.deepEqual(
    classifyExecution(without(makeEvidence(), 'exitCode')),
    expected('incomplete'),
  );
  assert.deepEqual(
    classifyExecution(makeEvidence({ exitCode: null })),
    expected('incomplete'),
  );
});

test('14. missing terminal outcome', () => {
  assert.deepEqual(
    classifyExecution(without(makeEvidence(), 'sessionOutcome')),
    expected('incomplete'),
  );
  assert.deepEqual(
    classifyExecution(makeEvidence({ sessionOutcome: null })),
    expected('incomplete'),
  );
});

test('15. running session', () => {
  const evidence = makeEvidence({
    exitCode: null,
    sessionOutcome: 'running',
    events: [start(), text(), finish()],
  });
  assert.deepEqual(classifyExecution(evidence), expected('incomplete'));
});

test('16. missing step completion', () => {
  assert.deepEqual(
    classifyExecution(
      makeEvidence({ events: [start(), text('partial')] }),
    ),
    expected('incomplete'),
  );
  assert.deepEqual(
    classifyExecution(makeEvidence({ events: [] })),
    expected('incomplete'),
  );
  assert.deepEqual(
    classifyExecution(without(makeEvidence(), 'events')),
    expected('incomplete'),
  );
});

test('17. contradictory exit and session outcome', () => {
  assert.deepEqual(
    classifyExecution(
      makeEvidence({ exitCode: 0, sessionOutcome: 'failed' }),
    ),
    expected('inconsistent'),
  );
  assert.deepEqual(
    classifyExecution(
      makeEvidence({ exitCode: 0, sessionOutcome: 'interrupted' }),
    ),
    expected('inconsistent', { interrupted: true }),
  );
  assert.deepEqual(
    classifyExecution(
      makeEvidence({ exitCode: 1, sessionOutcome: 'succeeded' }),
    ),
    expected('inconsistent'),
  );
});

test('18. success with error evidence', () => {
  assert.deepEqual(
    classifyExecution(
      makeEvidence({ events: [start(), error(), finish()] }),
    ),
    expected('inconsistent'),
  );
  assert.deepEqual(
    classifyExecution(makeEvidence({ timedOut: true })),
    expected('inconsistent'),
  );
  assert.deepEqual(
    classifyExecution(makeEvidence({ clientDisconnected: true })),
    expected('inconsistent'),
  );
});

test('19. invalid event ordering', () => {
  const orderings = [
    [finish()],
    [start(), start(), finish()],
    [start(), finish(), text('outside')],
    [text('outside'), start(), finish()],
  ];

  for (const events of orderings) {
    assert.deepEqual(
      classifyExecution(makeEvidence({ events })),
      expected('inconsistent'),
    );
  }
});

test('20. unknown event types', () => {
  const evidence = makeEvidence({
    events: [start(), { type: 'unknown' }, finish()],
  });
  assert.deepEqual(classifyExecution(evidence), expected('inconsistent'));
});

test('21. malformed input', () => {
  for (const input of [null, undefined, 'evidence', 7, []]) {
    assert.deepEqual(
      classifyExecution(input),
      expected('inconsistent'),
    );
  }

  const malformed = [
    makeEvidence({ exitCode: '0' }),
    makeEvidence({ exitCode: 1.5 }),
    makeEvidence({ sessionOutcome: 'cancelled' }),
    makeEvidence({ events: 'not-an-array' }),
    makeEvidence({ timedOut: 'false' }),
    makeEvidence({ clientDisconnected: 1 }),
    makeEvidence({ events: [null] }),
    makeEvidence({ events: [{}] }),
    makeEvidence({
      events: [start(), { type: 'text', text: 42 }, finish()],
    }),
  ];

  for (const evidence of malformed) {
    assert.deepEqual(
      classifyExecution(evidence),
      expected('inconsistent'),
    );
  }
});

test('22. input immutability', () => {
  const evidence = makeEvidence({
    exitCode: 1,
    sessionOutcome: 'failed',
    events: [start(), retry(), error(), finish()],
  });
  const snapshot = JSON.parse(JSON.stringify(evidence));

  assert.deepEqual(
    classifyExecution(evidence),
    expected('retry', { retryObserved: true }),
  );
  assert.deepEqual(evidence, snapshot);

  const frozen = makeEvidence({
    events: [start(), text(), finish()],
  });
  for (const event of frozen.events) {
    Object.freeze(event);
  }
  Object.freeze(frozen.events);
  Object.freeze(frozen);

  assert.deepEqual(classifyExecution(frozen), expected('success'));
});

test('23. determinism', () => {
  const samples = [
    makeEvidence(),
    makeEvidence({
      exitCode: 1,
      sessionOutcome: 'failed',
      events: [start(), error(), finish()],
    }),
    makeEvidence({
      exitCode: 130,
      sessionOutcome: 'interrupted',
      events: [retry(), start(), error(), finish()],
      timedOut: true,
    }),
  ];

  for (const sample of samples) {
    const first = classifyExecution(sample);
    const second = classifyExecution(sample);
    assert.deepEqual(first, second);
    assert.notStrictEqual(first, second);
  }

  assert.deepEqual(
    classifyExecution(samples[2]),
    expected('timeout', {
      retryObserved: true,
      interrupted: true,
    }),
  );
});

test('24. flags are preserved for inconsistent evidence', () => {
  const evidence = makeEvidence({
    exitCode: 0,
    sessionOutcome: 'interrupted',
    events: [retry(), start(), finish()],
  });
  assert.deepEqual(
    classifyExecution(evidence),
    expected('inconsistent', {
      retryObserved: true,
      interrupted: true,
    }),
  );
});

test('25. higher-priority outcomes override missing required evidence', () => {
  const timedOut = without(
    makeEvidence({
      sessionOutcome: 'running',
      events: [start()],
      timedOut: true,
    }),
    'exitCode',
  );
  assert.deepEqual(classifyExecution(timedOut), expected('timeout'));

  const failed = without(
    makeEvidence({
      sessionOutcome: 'failed',
      events: [start(), error(), finish()],
    }),
    'exitCode',
  );
  assert.deepEqual(classifyExecution(failed), expected('failure'));
});

test('26. precedence between non-contradictory outcomes', () => {
  const retryAndFailure = makeEvidence({
    exitCode: 1,
    sessionOutcome: 'failed',
    events: [retry(), start(), error(), finish()],
  });
  assert.deepEqual(
    classifyExecution(retryAndFailure),
    expected('retry', { retryObserved: true }),
  );

  const timeoutAndDisconnect = makeEvidence({
    exitCode: 1,
    sessionOutcome: 'failed',
    events: [start(), error(), finish()],
    timedOut: true,
    clientDisconnected: true,
  });
  assert.deepEqual(classifyExecution(timeoutAndDisconnect), expected('timeout'));
});

test('27. additional properties on valid objects are ignored', () => {
  const evidence = {
    exitCode: 0,
    sessionOutcome: 'succeeded',
    events: [
      { type: 'step_start', id: 'step-1' },
      { type: 'text', text: 'OK', format: 'plain' },
      { type: 'step_finish', id: 'step-1' },
    ],
    timedOut: false,
    clientDisconnected: false,
    metadata: { traceId: 'trace-1' },
  };
  assert.deepEqual(classifyExecution(evidence), expected('success'));
});
