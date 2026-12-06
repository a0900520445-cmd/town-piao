'use strict';
/** 讓 async 路由的錯誤自動交給 Express 的錯誤處理 */
module.exports = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
