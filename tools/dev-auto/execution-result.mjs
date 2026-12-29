const SESSION_OUTCOMES = new Set([
  'succeeded',
  'failed',
  'interrupted',
  'running',
  'unknown',
]);

const EVENT_TYPES = new Set([
  'step_start',
  'text',
  'step_finish',
  'retry',
  'error',
]);

function isRecord(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }

  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function makeResult(status, retryObserved, interrupted) {
  return {
    status,
    retryObserved,
    interrupted,
    requiresReview: status !== 'success',
  };
}

export function classifyExecution(evidence) {
  if (!isRecord(evidence)) {
    return makeResult('inconsistent', false, false);
  }

  const rawExitCode = evidence.exitCode;
  const rawSessionOutcome = evidence.sessionOutcome;
  const rawEvents = evidence.events;
  const rawTimedOut = evidence.timedOut;
  const rawClientDisconnected = evidence.clientDisconnected;

  let structurallyInvalid = false;
  let missingRequired = false;

  let exitCode = null;
  if (rawExitCode === undefined) {
    missingRequired = true;
  } else if (
    rawExitCode === null ||
    (typeof rawExitCode === 'number' && Number.isInteger(rawExitCode))
  ) {
    exitCode = rawExitCode;
  } else {
    structurallyInvalid = true;
  }

  let sessionOutcome = null;
  if (rawSessionOutcome === undefined) {
    missingRequired = true;
  } else if (
    rawSessionOutcome === null ||
    SESSION_OUTCOMES.has(rawSessionOutcome)
  ) {
    sessionOutcome = rawSessionOutcome;
  } else {
    structurallyInvalid = true;
  }

  let timedOut = false;
  if (rawTimedOut !== undefined) {
    if (typeof rawTimedOut === 'boolean') {
      timedOut = rawTimedOut;
    } else {
      structurallyInvalid = true;
    }
  }

  let clientDisconnected = false;
  if (rawClientDisconnected !== undefined) {
    if (typeof rawClientDisconnected === 'boolean') {
      clientDisconnected = rawClientDisconnected;
    } else {
      structurallyInvalid = true;
    }
  }

  const interrupted = sessionOutcome === 'interrupted';
  let retryObserved = false;
  let hasError = false;
  let sawStepStart = false;
  let completedSteps = 0;
  let activeStep = false;
  let orderingInvalid = false;

  if (rawEvents === undefined) {
    missingRequired = true;
  } else if (!Array.isArray(rawEvents)) {
    structurallyInvalid = true;
  } else {
    for (let index = 0; index < rawEvents.length; index += 1) {
      const event = rawEvents[index];

      if (!isRecord(event)) {
        structurallyInvalid = true;
        continue;
      }

      const type = event.type;

      if (typeof type !== 'string' || !EVENT_TYPES.has(type)) {
        structurallyInvalid = true;
        continue;
      }

      if (type === 'retry') {
        retryObserved = true;
        continue;
      }

      if (type === 'error') {
        hasError = true;
        continue;
      }

      if (type === 'text') {
        if (typeof event.text !== 'string') {
          structurallyInvalid = true;
        }
        if (!activeStep) {
          orderingInvalid = true;
        }
        continue;
      }

      if (type === 'step_start') {
        sawStepStart = true;
        if (activeStep) {
          orderingInvalid = true;
        } else {
          activeStep = true;
        }
        continue;
      }

      if (type === 'step_finish') {
        if (!activeStep) {
          orderingInvalid = true;
        } else {
          activeStep = false;
          completedSteps += 1;
        }
      }
    }
  }

  const contradictory =
    (exitCode === 0 &&
      (sessionOutcome === 'failed' || sessionOutcome === 'interrupted')) ||
    (typeof exitCode === 'number' &&
      exitCode !== 0 &&
      sessionOutcome === 'succeeded') ||
    (sessionOutcome === 'succeeded' &&
      (hasError || timedOut || clientDisconnected));

  if (structurallyInvalid || orderingInvalid || contradictory) {
    return makeResult('inconsistent', retryObserved, interrupted);
  }

  if (timedOut) {
    return makeResult('timeout', retryObserved, interrupted);
  }

  if (clientDisconnected) {
    return makeResult('disconnected', retryObserved, interrupted);
  }

  if (interrupted) {
    return makeResult('interrupted', retryObserved, interrupted);
  }

  if (retryObserved) {
    return makeResult('retry', retryObserved, interrupted);
  }

  const failed =
    sessionOutcome === 'failed' ||
    (typeof exitCode === 'number' && exitCode !== 0) ||
    hasError;

  if (failed) {
    return makeResult('failure', retryObserved, interrupted);
  }

  const succeeded =
    !missingRequired &&
    exitCode === 0 &&
    sessionOutcome === 'succeeded' &&
    sawStepStart &&
    completedSteps > 0 &&
    !activeStep;

  if (!succeeded) {
    return makeResult('incomplete', retryObserved, interrupted);
  }

  return makeResult('success', retryObserved, interrupted);
}
