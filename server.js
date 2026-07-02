import express from 'express';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Server as SocketServer } from 'socket.io';
import { GameServer } from './server/rooms.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const app = express();
const server = http.createServer(app);
const io = new SocketServer(server);

// 실시간 멀티플레이어 게임 서버 (방/게임 상태 권위 보유)
new GameServer(io);

const PORT = process.env.PORT || 3000;

// 정적 파일 서빙 (프론트엔드)
app.use(express.static(path.join(__dirname, 'public')));

// 헬스 체크 (Render 등에서 사용)
app.get('/healthz', (_req, res) => {
  res.json({ status: 'ok' });
});

// SPA 폴백
app.get('*', (_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

server.listen(PORT, () => {
  console.log(`노 땡스 서버 실행 중: http://localhost:${PORT}`);
});
