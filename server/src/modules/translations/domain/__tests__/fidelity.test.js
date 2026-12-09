import { describe, expect, it } from 'vitest';
import { fidelityFlags, normalizeDigits } from '../fidelity.js';

const meds = { medications: ['Epinephrine auto-injector', 'Cetirizine'] };

// Fixtures: [description, source, translation, expected flags]. All fictional.
const FIXTURES = [
  [
    'faithful Spanish',
    'Give Cetirizine 5 mg by mouth. Call 555-0100.',
    'Dé Cetirizine 5 mg por vía oral. Llame al 555-0100.',
    [],
  ],
  ['dose changed', 'Give Cetirizine 5 mg by mouth.', 'Dé Cetirizine 50 mg por vía oral.', ['numbers']],
  [
    'number dropped',
    'Repeat after 5 to 15 minutes if no improvement.',
    'Repita después de 15 minutos.',
    ['numbers'],
  ],
  [
    'medication name translated away',
    'Use the Epinephrine auto-injector in the outer thigh.',
    'Use el autoinyector de epinefrina en el muslo.',
    ['medications'],
  ],
  [
    'phone digits changed',
    'Call the nurse on 555-0100 then 911.',
    'Llame a la enfermera al 555-0101 y luego al 911.',
    ['numbers', 'contacts'],
  ],
  ['phone reformatted only', 'Call (555) 010-0199.', 'Llame al 555 010 0199.', []],
  ['email kept', 'Email nurse@school.example for questions.', 'Escriba a nurse@school.example.', []],
  ['email lost', 'Email nurse@school.example for questions.', 'Escriba a la enfermera.', ['contacts']],
  [
    'date rewritten',
    'Plan reviewed on 2027-01-15.',
    'Plan revisado el 15 de enero de 2027.',
    ['numbers', 'contacts', 'dates'],
  ],
  ['Arabic-Indic digits are the same digits', 'Give 5 mg.', 'أعط ٥ mg.', []],
  ['Devanagari digits are the same digits', 'Wait 15 minutes.', '१५ मिनट प्रतीक्षा करें।', []],
  ['decimal dose kept', 'Inject 0.15 mg.', 'Inyecte 0.15 mg.', []],
  ['decimal separator changed', 'Inject 0.15 mg.', 'Inyecte 0,15 mg.', ['numbers']],
  ['placeholder kept', 'Call ⟦1⟧ first.', 'Llame primero a ⟦1⟧.', []],
];

describe('translation fidelity', () => {
  it.each(FIXTURES)('%s', (_name, source, translated, expected) => {
    expect(fidelityFlags(source, translated, meds)).toEqual(expected);
  });
  it('normalises digits from other scripts', () => {
    expect(normalizeDigits('٠١٢٣ ۴۵ ६७ ８９')).toBe('0123 45 67 89');
  });
});
