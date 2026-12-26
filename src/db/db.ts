import Dexie, { type EntityTable } from 'dexie';
import type { DayKey } from '../lib/date';
import type { ActivityId, Sex } from '../engine/nutrition';
import type { CheckIn, ExerciseState, LadderState, MissedDay, SessionRecord, WeeklySchedule } from '../engine/types';
import { DEFAULT_SCHEDULE } from '../engine/templates';
import { SEED_LOADS } from '../engine/progression';

export interface Settings {
  id: 'me';
  sex: Sex;
  birthYear: number;
  heightCm: number;
  startWeightKg: number;
  goalWeightKg: number;
  activity: ActivityId;
  /** weight the current calorie target was based on (recalculated every 2 kg) */
  calorieBasisKg: number | null;
  waterTargetMl: number;
  programStart: DayKey;
  schedule: WeeklySchedule;
  disclaimerAcceptedAt: number | null;
  lastBackupAt: number | null;
  /** last day for which missed days were computed */
  missedCheckedThrough: DayKey | null;
  healthConnectEnabled: boolean;
  lastHealthSyncAt: number | null;
  /** Google Gemini API key for photo/voice food logging (kept only on this device). */
  aiKey?: string | null;
  aiModel?: string | null;
  reminders?: Reminders;
  /** sweets rule: allowed only on this weekday (0 = Monday … 6 = Sunday), up to this many servings */
  sweetsDay?: number;
  sweetsCap?: number;
  /** day the 1-kg fat bank started counting */
  fatBankStart?: DayKey | null;
  /** what he eats, so a photo is never read as something he doesn't eat */
  diet?: Diet;
  /** how he takes his tea and coffee (one tap logs one cup of this) */
  cups?: { chai: Cup; coffee: Cup };
  /** his last few corrections of photo readings; sent with the next photo so it learns his portions */
  corrections?: string[];
}

export type Diet = 'veg' | 'egg' | 'all';
export interface Cup {
  milkMl: number;
  sugarTsp: number;
}
export const DEFAULT_CUPS: { chai: Cup; coffee: Cup } = { chai: { milkMl: 75, sugarTsp: 1 }, coffee: { milkMl: 75, sugarTsp: 1 } };

/** A quick at-home burst (squats, plank, jumping jacks…) logged from the home screen. */
export interface MicroWorkout {
  id?: number;
  date: DayKey;
  name: string;
  minutes: number;
  kcal: number;
  at: number;
}

export interface Reminders {
  enabled: boolean;
  /** HH:mm per meal slot id; a reminder fires only if nothing is logged in that slot yet */
  meals: Record<string, string>;
  workout: string | null;
  weighIn: string | null;
}

export const DEFAULT_REMINDERS: Reminders = {
  enabled: true,
  meals: { breakfast: '10:00', lunch: '14:30', snacks: '18:00', dinner: '21:30' },
  workout: '18:30',
  weighIn: '07:30',
};

/** Body composition from the Galaxy Watch (via Samsung Health › Health Connect) or typed in. */
export interface BodyComp {
  date: DayKey;
  bodyFatPct?: number | null;
  skeletalMuscleKg?: number | null;
  bmrKcal?: number | null;
  restingHr?: number | null;
  source: 'manual' | 'healthconnect';
}

export interface WeightEntry {
  date: DayKey;
  kg: number;
  source: 'manual' | 'healthconnect';
  at: number;
}
export interface WaistEntry {
  date: DayKey;
  cm: number;
}
export interface StepsEntry {
  date: DayKey;
  count: number;
  source: 'manual' | 'healthconnect' | 'samsung-csv';
}
/** Meal slot id: 'breakfast' | 'midmorning' | 'lunch' | 'snacks' | 'dinner' | 'latenight' | 'extra-N' (as many as you like). */
export type Meal = string;
export interface Nutrients {
  kcal: number;
  protein: number;
  carbs: number;
  fat: number;
  fibre: number | null;
}
export interface FoodLog extends Nutrients {
  id?: number;
  date: DayKey;
  meal: Meal;
  foodId: string;
  name: string;
  grams: number;
  /** human-readable amount, e.g. "2 × chapati (36 g)" */
  amount: string;
  source: string;
  at: number;
  /** sweets / sugary drink (for the Sunday-only sweets rule) */
  sweet?: boolean;
  /** the photo or note this came from */
  captureId?: number;
}

/**
 * waiting: saved on the phone, to be read (now, or when there is internet)
 * reading: being read right now
 * saved:   read, and the entries are in the log
 * confirm: read, but the value looks unlikely (e.g. weight 9 kg off), so one tap is needed
 * failed:  could not be read; the photo is kept
 */
export type CaptureStatus = 'waiting' | 'reading' | 'saved' | 'confirm' | 'failed';
export type CaptureKind = 'meal' | 'water' | 'weight' | 'body' | 'waist' | 'steps' | 'workout' | 'nothing';

export interface Reading {
  waterMl?: number | null;
  weightKg?: number | null;
  bodyFatPct?: number | null;
  muscleKg?: number | null;
  waistCm?: number | null;
  steps?: number | null;
  activity?: string | null;
  minutes?: number | null;
  activityKcal?: number | null;
}

/** One photo (or one spoken/typed note) on its way into the log. Written before anything else happens, so it can't be lost. */
export interface Capture {
  id?: number;
  date: DayKey;
  /** when it was eaten (the photo's own time for a gallery picture) */
  at: number;
  createdAt: number;
  meal: Meal;
  /** JPEG data URL; reduced to a small picture a few days after it has been read, removed after 60 days */
  image: string | null;
  small?: boolean;
  /** typed or spoken words, when there is no photo */
  text: string | null;
  /** what he said was wrong with the reading */
  fix?: string | null;
  status: CaptureStatus;
  attempts: number;
  nextTryAt: number;
  error?: { code: string; message: string } | null;
  kind?: CaptureKind;
  title?: string | null;
  note?: string | null;
  /** the reader itself said it was unsure */
  unsure?: boolean;
  reading?: Reading | null;
  model?: string | null;
  savedAt?: number;
  /** rows this capture replaced, so Undo can put them back */
  before?: { table: string; key: string | number; row: unknown | null }[];
}
export interface CustomFood {
  id: string;
  name: string;
  /** per 100 g */
  per100: Nutrients;
  servingG: number;
  servingLabel: string;
  source: string;
  barcode?: string;
  createdAt: number;
}
export interface SavedMeal {
  id?: number;
  name: string;
  items: Omit<FoodLog, 'id' | 'date' | 'at'>[];
}
export interface ExternalWorkout {
  id: string;
  date: DayKey;
  type: string;
  durationMin: number;
  kcal: number | null;
  sourceName: string | null;
}
export interface ActiveEnergy {
  date: DayKey;
  kcal: number;
}
export interface WaterEntry {
  date: DayKey;
  ml: number;
}

export class FitDB extends Dexie {
  settings!: EntityTable<Settings, 'id'>;
  checkIns!: EntityTable<CheckIn, 'date'>;
  sessions!: EntityTable<SessionRecord, 'id'>;
  missed!: EntityTable<MissedDay, 'date'>;
  exerciseState!: EntityTable<ExerciseState, 'key'>;
  ladderState!: EntityTable<LadderState, 'id'>;
  weights!: EntityTable<WeightEntry, 'date'>;
  waists!: EntityTable<WaistEntry, 'date'>;
  steps!: EntityTable<StepsEntry, 'date'>;
  foodLogs!: EntityTable<FoodLog, 'id'>;
  customFoods!: EntityTable<CustomFood, 'id'>;
  savedMeals!: EntityTable<SavedMeal, 'id'>;
  water!: EntityTable<WaterEntry, 'date'>;
  externalWorkouts!: EntityTable<ExternalWorkout, 'id'>;
  activeEnergy!: EntityTable<ActiveEnergy, 'date'>;
  bodyComp!: EntityTable<BodyComp, 'date'>;
  microWorkouts!: EntityTable<MicroWorkout, 'id'>;
  captures!: EntityTable<Capture, 'id'>;

  constructor(name = 'fitos') {
    super(name);
    // Schema history. Never edit an existing version — add a new version() with an upgrade().
    this.version(1).stores({
      settings: 'id',
      checkIns: 'date',
      sessions: '++id, date, kind, [kind+date]',
      missed: 'date',
      exerciseState: 'key',
      ladderState: 'id',
      weights: 'date',
      waists: 'date',
      steps: 'date',
      foodLogs: '++id, date, foodId',
      customFoods: 'id, barcode, name',
      savedMeals: '++id, name',
      water: 'date',
      externalWorkouts: 'id, date',
      activeEnergy: 'date',
    });
    this.version(2)
      .stores({ bodyComp: 'date', microWorkouts: '++id, date' })
      .upgrade(async (tx) => {
        await tx
          .table('settings')
          .toCollection()
          .modify((s: Settings) => {
            if (s.reminders === undefined) s.reminders = DEFAULT_REMINDERS;
            if (s.aiKey === undefined) s.aiKey = null;
            if (!s.fatBankStart) s.fatBankStart = todayIST();
            // Dec 2026: training mostly at home for now — the gym can still be picked in the daily check-in.
            if (s.schedule?.defaultLocation) s.schedule.defaultLocation = s.schedule.defaultLocation.map(() => 'home');
          });
        // Home plans no longer use a chair: the push and squat ladders each lost their chair step (index 1 / index 0).
        await tx
          .table('ladderState')
          .toCollection()
          .modify((l: { id: string; level: number }) => {
            if (l.id === 'push' && l.level >= 1) l.level -= 1;
            if (l.id === 'squat' && l.level >= 1) l.level -= 1;
          });
      });
    // v3 (one-photo logging) only adds a table. No existing row is read or rewritten.
    this.version(3).stores({ captures: '++id, date, status' });
  }
}

export const db = new FitDB();

export const SCHEMA_VERSION = 3;
export const TABLES = [
  'settings',
  'checkIns',
  'sessions',
  'missed',
  'exerciseState',
  'ladderState',
  'weights',
  'waists',
  'steps',
  'foodLogs',
  'customFoods',
  'savedMeals',
  'water',
  'externalWorkouts',
  'activeEnergy',
  'bodyComp',
  'microWorkouts',
  'captures',
] as const;

function todayIST(): DayKey {
  return new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
}

export function defaultSettings(today: DayKey): Settings {
  return {
    id: 'me',
    sex: 'male',
    birthYear: 1989, // 37 in 2026
    heightCm: 183,
    startWeightKg: 100,
    goalWeightKg: 85,
    activity: 'light',
    calorieBasisKg: 100,
    waterTargetMl: 3000,
    programStart: today,
    schedule: DEFAULT_SCHEDULE,
    disclaimerAcceptedAt: null,
    lastBackupAt: null,
    missedCheckedThrough: null,
    healthConnectEnabled: false,
    lastHealthSyncAt: null,
    aiKey: null,
    aiModel: null,
    reminders: DEFAULT_REMINDERS,
    fatBankStart: today,
  };
}

/** First run: create the seed profile and the starting loads from the reference lifts. */
export async function ensureSeeded(database: FitDB, today: DayKey): Promise<Settings> {
  return database.transaction('rw', database.settings, database.exerciseState, async () => {
    const existing = await database.settings.get('me');
    if (existing) return existing;
    const s = defaultSettings(today);
    await database.settings.put(s);
    for (const [key, load] of Object.entries(SEED_LOADS)) {
      if (!(await database.exerciseState.get(key))) await database.exerciseState.put({ key, load, failStreak: 0, updatedAt: today });
    }
    return s;
  });
}
