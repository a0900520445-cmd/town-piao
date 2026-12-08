'use strict';
const express = require('express');
const { requireAdminPage } = require('../../middleware/auth');

const router = express.Router();
const ALL = ['super', 'manager', 'operator'];
const MGR = ['super', 'manager'];

/** 後台頁面清單：導覽列與權限都由這裡決定 */
const PAGES = {
  dashboard: { title: '總覽', group: '開票', roles: ALL },
  count: { title: '開票作業', group: '開票', roles: ALL },
  auto: { title: '自動開票', group: '開票', roles: MGR },
  candidates: { title: '候選人', group: '資料', roles: MGR },
  stations: { title: '投開票所', group: '資料', roles: MGR },
  announcements: { title: '公告', group: '資料', roles: MGR },
  elections: { title: '選舉設定', group: '系統', roles: ['super'] },
  users: { title: '管理員帳號', group: '系統', roles: ['super'] },
  audit: { title: '操作紀錄', group: '系統', roles: MGR },
  tools: { title: '匯出與工具', group: '系統', roles: ['super'] },
  account: { title: '我的帳號', group: '帳號', roles: ALL },
};

router.get('/', (req, res) => res.redirect(req.admin ? '/admin/dashboard' : '/admin/login'));

router.get('/:page', requireAdminPage, (req, res, next) => {
  const def = PAGES[req.params.page];
  if (!def) return next();
  if (!def.roles.includes(req.admin.role)) return res.redirect('/admin/dashboard');

  const nav = Object.entries(PAGES)
    .filter(([, p]) => p.roles.includes(req.admin.role) && p.group !== '帳號')
    .map(([key, p]) => ({ key, title: p.title, group: p.group }));

  res.render('admin/app', {
    title: def.title,
    page: req.params.page,
    pageTitle: def.title,
    nav,
    admin: {
      id: req.admin.id,
      username: req.admin.username,
      displayName: req.admin.display_name,
      role: req.admin.role,
    },
  });
});

module.exports = router;
