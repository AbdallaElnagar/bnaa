import { z } from 'zod';

// Optional numeric form fields arrive as '' when left blank (FormData always
// submits the input), so .default('0') never fires and the regex rejected
// them with 'invalid amount' (contract value left empty in the pilot).
// Treat blank/missing as '0' consistently for money, quantity and percent.
const numStr = (re: RegExp, message: string) =>
  z.string().optional()
    .transform(v => v?.trim() || '0')
    .pipe(z.string().regex(re, message));

export const moneyStr = numStr(/^\d+(\.\d{1,2})?$/, 'invalid amount');
export const qtyStr = numStr(/^\d+(\.\d{1,3})?$/, 'invalid quantity');
export const percentStr = numStr(/^\d+(\.\d{1,2})?$/, 'invalid percent')
  .refine(v => Number(v) <= 100, 'percent > 100');
// Price index is required and must be > 0: blank stays an error.
export const indexStr = z.string().trim().regex(/^\d+(\.\d{1,4})?$/, 'invalid index')
  .refine(v => Number(v) > 0, 'index must be > 0');
