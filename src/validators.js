'use strict';
const { z } = require('zod');
const { HttpError } = require('./utils/httpError');

/* ── 共用欄位 ─────────────────────────────── */
const num = (label, min = 0, max = 1_000_000_000) =>
  z.preprocess(
    (v) => (typeof v === 'string' && v.trim() !== '' ? Number(v) : v),
    z
      .number({ required_error: `${label}必填`, invalid_type_error: `${label}必須為數字` })
      .int(`${label}必須為整數`)
      .min(min, `${label}不可小於 ${min}`)
      .max(max, `${label}不可大於 ${max.toLocaleString('en-US')}`)
  );

const str = (label, max = 100) =>
  z
    .string({ required_error: `${label}必填`, invalid_type_error: `${label}格式錯誤` })
    .trim()
    .min(1, `${label}不可空白`)
    .max(max, `${label}不可超過 ${max} 字`);

const optStr = (label, max = 500) =>
  z.string().trim().max(max, `${label}不可超過 ${max} 字`).nullish().transform((v) => v || null);

const hexColor = z.string({ required_error: '請選擇代表色' }).regex(/^#[0-9a-fA-F]{6}$/, '顏色格式需為 #RRGGBB');

const dateStr = z
  .string()
  .trim()
  .nullish()
  .transform((v) => v || null)
  .refine((v) => v === null || /^\d{4}-\d{2}-\d{2}$/.test(v), '日期格式需為 YYYY-MM-DD');

const photoUrl = z
  .string()
  .trim()
  .max(500, '照片網址過長')
  .nullish()
  .transform((v) => v || null)
  .refine((v) => v === null || /^https?:\/\//i.test(v), '照片網址需以 http:// 或 https:// 開頭');

const bool = z.boolean().optional().default(false);
const role = z.enum(['super', 'manager', 'operator'], { errorMap: () => ({ message: '角色不正確' }) });
const password = z.string({ required_error: '密碼必填' }).min(8, '密碼至少 8 個字元').max(72, '密碼不可超過 72 個字元');

/* ── 各表單 ───────────────────────────────── */
const schemas = {
  login: z.object({
    username: str('帳號', 30),
    password: z.string({ required_error: '請輸入密碼' }).min(1, '請輸入密碼').max(200),
  }),

  election: z.object({
    name: str('選舉名稱', 80),
    area: str('選舉區', 40),
    commissionName: str('主辦單位', 60),
    electionDate: dateStr,
    totalElectors: num('選舉人數', 0),
    isDemo: bool,
  }),

  electionStatus: z.object({
    status: z.enum(['preparing', 'counting', 'finished'], { errorMap: () => ({ message: '狀態不正確' }) }),
  }),

  candidate: z.object({
    number: num('號次', 1, 99),
    name: str('姓名', 30),
    party: str('推薦政黨', 30),
    partyColor: hexColor,
    slogan: optStr('政見標語', 80),
    bio: optStr('簡介', 2000),
    photoUrl,
  }),

  station: z.object({
    code: str('代碼', 12).regex(/^[A-Za-z0-9-]+$/, '代碼僅能使用英數字與連字號'),
    name: str('投開票所名稱', 60),
    village: str('里別', 30),
    electors: num('選舉人數', 0, 100_000_000),
  }),

  electorsTotal: z.object({ totalElectors: num('總選舉人數', 0) }),

  distribute: z.object({
    total: num('總選舉人數', 1),
    mode: z.enum(['even', 'random', 'proportional'], { errorMap: () => ({ message: '分配方式不正確' }) }),
    scope: z.enum(['all', 'empty'], { errorMap: () => ({ message: '分配範圍不正確' }) }),
  }),

  count: z.object({
    votes: z.record(z.string().uuid('候選人編號不正確'), num('得票數', 0, 100_000_000)),
    invalid: num('無效票', 0, 100_000_000),
    status: z.enum(['pending', 'counting', 'done'], { errorMap: () => ({ message: '開票狀態不正確' }) }),
    expectedUpdatedAt: z.string().nullish(),
  }),

  announcement: z.object({
    title: str('標題', 100),
    body: optStr('內容', 2000),
    level: z.enum(['info', 'important'], { errorMap: () => ({ message: '重要程度不正確' }) }),
    pinned: bool,
    published: bool,
  }),

  userCreate: z.object({
    username: z.string({ required_error: '帳號必填' }).regex(/^[A-Za-z0-9_.-]{3,30}$/, '帳號需為 3–30 字的英數字、底線、點或連字號'),
    displayName: str('顯示名稱', 30),
    role,
    password,
  }),

  userUpdate: z.object({
    displayName: str('顯示名稱', 30),
    role,
    isActive: z.boolean({ required_error: '請選擇帳號狀態' }),
    password: z
      .string()
      .max(72, '密碼不可超過 72 個字元')
      .nullish()
      .transform((v) => v || null)
      .refine((v) => v === null || v.length >= 8, '密碼至少 8 個字元'),
  }),

  changePassword: z.object({
    currentPassword: z.string({ required_error: '請輸入目前密碼' }).min(1, '請輸入目前密碼'),
    newPassword: password,
  }),

  simulate: z.object({ steps: num('步數', 1, 50) }),

  autoStart: z.object({
    targets: z.record(z.string().uuid('候選人編號不正確'), num('最終票數', 0, 1_000_000_000)),
    invalid: num('無效票', 0, 100_000_000),
    minutes: z.preprocess(
      (v) => (typeof v === 'string' && v.trim() !== '' ? Number(v) : v),
      z.number({ required_error: '請輸入開票時間', invalid_type_error: '開票時間必須為數字' }).min(0.5, '開票時間至少 0.5 分鐘').max(240, '開票時間不可超過 240 分鐘')
    ),
    finishAction: z.enum(['none', 'finish', 'declare'], { errorMap: () => ({ message: '完成後動作不正確' }) }),
    winnerId: z.string().uuid('預設當選人不正確').nullish().transform((v) => v || null),
    volatility: z.enum(['low', 'mid', 'high']).optional().default('mid'),
    pace: z.enum(['steady', 'bursty', 'late']).optional().default('bursty'),
  }),
};

/** 驗證並回傳乾淨資料；失敗時丟出 422 並指出第一個錯誤 */
function parse(schema, data) {
  const result = schema.safeParse(data);
  if (!result.success) {
    const issue = result.error.issues[0];
    throw new HttpError(422, issue.message, 'VALIDATION', issue.path.join('.'));
  }
  return result.data;
}

module.exports = { schemas, parse };
