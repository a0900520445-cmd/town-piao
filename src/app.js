'use strict';
const path = require('path');
const express = require('express');
const helmet = require('helmet');
const compression = require('compression');
const cookieParser = require('cookie-parser');
const morgan = require('morgan');
const rateLimit = require('express-rate-limit');
const config = require('./config');
const { jsonForScript } = require('./utils/format');
const { notFound, errorHandler } = require('./middleware/errors');

const app = express();
const ASSET_VERSION = Date.now().toString(36);

app.set('trust proxy', 1); // Render 在前面有一層代理，這樣才拿得到真實 IP
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, '..', 'views'));
app.disable('x-powered-by');

app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", 'https://fonts.googleapis.com'],
        styleSrcAttr: ["'unsafe-inline'"],
        fontSrc: ["'self'", 'https://fonts.gstatic.com'],
        imgSrc: ["'self'", 'data:', 'https:'],
        connectSrc: ["'self'", 'ws:', 'wss:'],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'self'"],
        upgradeInsecureRequests: config.isProd ? [] : null,
      },
    },
    crossOriginEmbedderPolicy: false,
  })
);
app.use(compression());
if (process.env.NODE_ENV !== 'test') app.use(morgan(config.isProd ? 'tiny' : 'dev'));
app.use(express.json({ limit: '200kb' }));
app.use(express.urlencoded({ extended: false, limit: '50kb' }));
app.use(cookieParser());
app.use(
  express.static(path.join(__dirname, '..', 'public'), {
    maxAge: config.isProd ? '7d' : 0,
    etag: true,
  })
);

// 所有頁面共用的樣板變數；public 路由會用實際選舉資料覆蓋 site
app.use((req, res, next) => {
  res.locals.assetVersion = ASSET_VERSION;
  res.locals.jsonForScript = jsonForScript;
  res.locals.site = { commission: '選舉委員會', electionName: '選舉開票系統', area: '', status: '', isDemo: false };
  next();
});

app.get('/healthz', (req, res) => res.type('text').send('ok'));

app.use('/api', rateLimit({ windowMs: 60 * 1000, limit: 180, standardHeaders: true, legacyHeaders: false }), require('./routes/api'));
app.use('/admin', require('./routes/admin'));
app.use('/', require('./routes/public'));

app.use(notFound);
app.use(errorHandler);

module.exports = app;
