import { PASSWORD_MIN_LENGTH } from '@allergy-school/shared';

/** Simple, explainable strength hint. The server enforces the real rule (minimum length). */
export function passwordScore(pw) {
  if (!pw) return 0;
  let score = pw.length >= PASSWORD_MIN_LENGTH ? 2 : pw.length >= 8 ? 1 : 0;
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(pw)).length;
  if (pw.length >= PASSWORD_MIN_LENGTH && classes >= 3) score += 1;
  if (pw.length >= 16) score += 1;
  return Math.min(score, 4);
}

export function PasswordStrength({ password }) {
  const score = passwordScore(password);
  const labels = ['Too short', 'Too short', 'Acceptable', 'Strong', 'Very strong'];
  const colors = ['bg-red-700', 'bg-red-700', 'bg-amber-700', 'bg-teal-700', 'bg-teal-700'];
  return (
    <div className="flex flex-col gap-1" aria-live="polite">
      <div className="flex gap-1" aria-hidden="true">
        {[1, 2, 3, 4].map((i) => (
          <span key={i} className={`h-1.5 flex-1 rounded-full ${i <= score ? colors[score] : 'bg-border'}`} />
        ))}
      </div>
      <p className="text-body-sm text-text-muted">
        Password strength:{' '}
        <span className="font-medium text-text">{password ? labels[score] : 'not set'}</span>. Use at least{' '}
        {PASSWORD_MIN_LENGTH} characters; a phrase of several words works well.
      </p>
    </div>
  );
}
