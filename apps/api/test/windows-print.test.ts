/**
 * The real Windows print spooler path (apps/hub/src/windows-print.mjs), on a Windows PC only. It lists the installed
 * printers and refuses a name that doesn't exist. To also send a slip, name a printer that throws it away (on most PCs
 * "OneNote (Desktop)", whose port is nul:) or a real thermal printer with paper:
 *
 *   PAHUNA_TEST_WINDOWS_PRINTER="OneNote (Desktop)" npx vitest run test/windows-print.test.ts
 */
import { EscPos } from '@pahuna/domain';
import { WindowsPrinters } from '@pahuna/hub/windows-print';
import { afterAll, describe, expect, it } from 'vitest';

const target = process.env.PAHUNA_TEST_WINDOWS_PRINTER;

describe.skipIf(!WindowsPrinters.supported)('printing to a printer installed in Windows', () => {
  const w = new WindowsPrinters();
  afterAll(() => w.stop());

  it('lists the printers Windows has', async () => {
    const names = await w.list(120_000); // PowerShell can take long to start while other test suites are busy
    expect(Array.isArray(names)).toBe(true);
    if (target) expect(names).toContain(target);
  }, 150_000);

  it('a printer that does not exist gives a plain reason', async () => {
    await expect(w.print('No Such Printer 12345', new Uint8Array([27, 64]), 120_000)).rejects.toThrow(/No printer called 'No Such Printer 12345'/);
  }, 150_000);

  it.skipIf(!target)('sends a KOT-sized slip through the spooler, quickly once warm', async () => {
    const slip = new EscPos(80).align('center').bold().line('Pahuna Windows print test').bold(false).line('USB / Bluetooth').rule().feed(3).cut().bytes();
    await w.print(target!, slip);
    const t0 = Date.now();
    await w.print(target!, slip);
    expect(Date.now() - t0).toBeLessThan(3000);
  }, 150_000);
});
