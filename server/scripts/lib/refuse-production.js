// Imported first by development-only scripts. ESM evaluates imports in order, so this runs before
// configuration is loaded by any later import.
if (process.env.NODE_ENV === 'production') {
  console.error('Refusing to run a development-only script: NODE_ENV is production.');
  process.exit(1);
}
