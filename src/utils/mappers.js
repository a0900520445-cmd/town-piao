'use strict';
/** 資料庫欄位（snake_case）轉成 API 回傳格式（camelCase） */

const electionDto = (e) => ({
  id: e.id,
  name: e.name,
  area: e.area,
  commissionName: e.commission_name,
  electionDate: e.election_date,
  status: e.status,
  totalElectors: e.total_electors,
  isCurrent: e.is_current,
  isDemo: e.is_demo,
  finishedAt: e.finished_at,
  createdAt: e.created_at,
  updatedAt: e.updated_at,
});

const candidateDto = (c) => ({
  id: c.id,
  number: c.number,
  name: c.name,
  party: c.party,
  partyColor: c.party_color,
  slogan: c.slogan,
  bio: c.bio,
  photoUrl: c.photo_url,
  isElected: c.is_elected,
  updatedAt: c.updated_at,
});

const stationDto = (s) => ({
  id: s.id,
  code: s.code,
  name: s.name,
  village: s.village,
  electors: s.electors,
  status: s.status,
  invalidVotes: s.invalid_votes,
  countedAt: s.counted_at,
  updatedAt: s.updated_at,
  updatedBy: s.updated_by,
});

const announcementDto = (a) => ({
  id: a.id,
  title: a.title,
  body: a.body,
  level: a.level,
  pinned: a.pinned,
  published: a.published,
  createdAt: a.created_at,
  updatedAt: a.updated_at,
});

const adminDto = (a) => ({
  id: a.id,
  username: a.username,
  displayName: a.display_name,
  role: a.role,
  isActive: a.is_active,
  lastLoginAt: a.last_login_at,
  createdAt: a.created_at,
});

const auditDto = (l) => ({
  id: l.id,
  adminName: l.admin_name,
  action: l.action,
  target: l.target,
  detail: l.detail,
  ip: l.ip,
  createdAt: l.created_at,
});

module.exports = { electionDto, candidateDto, stationDto, announcementDto, adminDto, auditDto };
