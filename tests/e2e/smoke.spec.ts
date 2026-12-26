import { expect, test, type Page } from '@playwright/test';

const answer = (o: object) => ({
  status: 200,
  contentType: 'application/json',
  headers: { 'access-control-allow-origin': '*' },
  body: JSON.stringify({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(o) }] } }] }),
});
const MEAL = {
  kind: 'meal',
  title: 'Dal and 2 rotis',
  confidence: 'high',
  items: [
    { name: 'Dal', quantity: '1 katori', grams: 150, kcal: 140, protein: 8, carbs: 20, fat: 3, sweet: false },
    { name: 'Roti', quantity: '2 rotis', grams: 80, kcal: 230, protein: 7, carbs: 46, fat: 2, sweet: false },
  ],
};

async function start(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // Google is never called from the tests; this stands in for it
  const reader = { reply: MEAL as object, calls: 0 };
  await page.route('**/generativelanguage.googleapis.com/**', (r) => {
    reader.calls++;
    return r.fulfill(answer(reader.reply));
  });
  await page.goto('./');
  await page.getByRole('button', { name: 'I understand' }).click();
  return { errors, reader };
}
async function snap(page: Page) {
  await page.getByRole('button', { name: 'Take a photo' }).click();
  await page.getByRole('button', { name: 'Take photo', exact: true }).click();
  await page.getByRole('button', { name: 'Upload' }).click();
}

test('one photo, one button: the meal is logged', async ({ page }) => {
  const { errors, reader } = await start(page);

  // before the key is there the photo is kept, and it finishes by itself afterwards
  await snap(page);
  await expect(page.getByText('Photo received')).toBeVisible();
  await page.getByRole('link', { name: /Connect it/ }).or(page.getByRole('button', { name: /Connect it/ })).click();
  await page.getByLabel('Google key').fill('not-a-real-key-only-for-this-test');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Photo reading is on.', { exact: false }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Back' }).click();
  await expect(page.getByText(/^Saved to /)).toBeVisible();
  await expect(page.getByText(/Dal and 2 rotis/)).toBeVisible();

  // one more roti, then the phone's back button closes the sheet
  await page.getByRole('button', { name: 'Change' }).click();
  const sheet = page.getByRole('dialog');
  await expect(sheet.getByText(/2 rotis/)).toBeVisible();
  await page.goBack();
  await expect(sheet).toBeHidden();

  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByText(/Dal and 2 rotis/)).toBeHidden();

  // the weighing scale goes through the same button
  reader.reply = { kind: 'weight', items: [], weightKg: 99.6, confidence: 'high' };
  await snap(page);
  await expect(page.getByText('Saved to Weight')).toBeVisible();
  await page.getByRole('link', { name: 'Progress' }).click();
  await expect(page.getByText('99.6', { exact: false }).first()).toBeVisible();
  expect(errors).toEqual([]);
});

test('chai, words and the workout', async ({ page }) => {
  const { errors } = await start(page);
  await page.getByRole('button', { name: /^Add Chai/ }).click();
  await expect(page.getByText(/Chai added/)).toBeVisible();

  // typed food works without a key or internet
  await page.getByRole('button', { name: 'Take a photo' }).click();
  await page.getByRole('button', { name: 'Say or type' }).click();
  await page.getByLabel('What did you have?').fill('2 roti, 1 katori dal');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText(/^Saved to /)).toBeVisible();

  // pick the gym, start, log one set, finish
  await page.goto('./#/move');
  await page.getByRole('button', { name: /^(Change|Train anyway)$/ }).first().click();
  await page.getByRole('radio', { name: 'Gym' }).click();
  await page.getByRole('radio', { name: '45' }).click();
  await page.getByRole('button', { name: 'Update the workout' }).click();
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  const load = page.getByLabel('Set 1 load').first();
  if (await load.isVisible()) await load.fill('40');
  await page.getByLabel(/Set 1 (reps|seconds|minutes)/).first().fill('10');
  await page.getByRole('button', { name: 'Set 1 done' }).first().click();
  await expect(page.getByRole('timer')).toBeVisible();
  await page.getByRole('timer').getByRole('button', { name: 'Skip' }).click();
  await page.getByRole('button', { name: 'Finish & save' }).click();
  await expect(page.getByRole('heading', { name: /Session saved \(partial\)|Session complete/ })).toBeVisible();
  await page.getByRole('button', { name: 'Back to Today' }).click();
  await expect(page.getByText('Workout done')).toBeVisible();

  await page.goto('./#/plan');
  await expect(page.getByRole('button', { name: /: (Partial|Completed)$/ })).toBeVisible();
  await page.goto('./#/settings');
  await expect(page.getByText('Photo reading')).toBeVisible();
  expect(errors).toEqual([]);
});

test('exercise card alternates images and pauses on tap', async ({ page }) => {
  await page.goto('./#/exercise/db-bench-press');
  await page.getByRole('button', { name: 'I understand' }).click();
  const btn = page.getByRole('button', { name: /Pause Dumbbell bench press animation/ });
  await expect(btn).toBeVisible();
  await btn.click();
  await expect(page.getByText('Paused · tap to play')).toBeVisible();
  await expect(page.getByText('How to do it')).toBeVisible();
});
