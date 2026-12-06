// The bounds of a playground run, for each executor: generous for real code, small enough that a
// runaway loop ends in seconds (and Stop always ends it by terminating the Worker).
import type { VbaExecLimits } from 'vba-interpreter/exec';

export const PLAYGROUND_LIMITS: Partial<VbaExecLimits> = {
	maxSteps: 200_000_000,
	maxMillis: 15_000,
	maxCallDepth: 500,
};
