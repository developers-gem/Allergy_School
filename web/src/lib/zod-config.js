// @ts-check
import { z } from 'zod';

// Zod 4 probes for eval support with `Function('')` to compile faster validators. The CSP forbids eval
// (script-src 'self'), so turn the probe and the JIT off: validation results are the same.
z.config({ jitless: true });
