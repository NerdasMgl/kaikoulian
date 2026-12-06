import 'reflect-metadata';
import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { Request, Response, NextFunction } from 'express';
import { authenticate, HttpError } from '../../../packages/application/src/core';
import { pool, startQueue } from '../../../packages/db/src/index';
import { migrate } from '../../../packages/db/src/migrate';
import { reconcileSessions } from '../../../packages/application/src/practice';
import { CoreController } from './core.controller';
import { MediaController } from './media.controller';
import { StaffModule } from './staff.module';

@Catch()
class Errors implements ExceptionFilter {
  catch(error: any, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    if (res.headersSent) return;
    const status = error instanceof HttpException ? error.getStatus() : Number(error.status) || 500;
    if (status >= 500) console.error('API failure', error.name, error.code ?? 'unclassified');
    res
      .status(status >= 400 && status <= 599 ? status : 500)
      .json({
        message:
          status < 500 || error instanceof HttpError ? error.message : '本次请求未完成，请稍后重新打开',
      });
  }
}
@Module({ imports: [StaffModule], controllers: [CoreController, MediaController] })
class AppModule {}
export async function bootstrap() {
  if (!process.env.DATABASE_URL || !process.env.MEETING_ENV) throw new Error('缺少独立环境配置');
  await migrate();
  await startQueue();
  const app = await NestFactory.create(AppModule, { logger: ['error', 'warn'] });
  app.setGlobalPrefix('api');
  app.useGlobalFilters(new Errors());
  const origins = new Set(
    (process.env.MEETING_WEB_ORIGINS || 'http://127.0.0.1:4721,http://localhost:4721').split(','),
  );
  app.use(async (req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (!req.path.startsWith('/api/')) {
      next();
      return;
    }
    if (
      !['GET', 'HEAD', 'OPTIONS'].includes(req.method) &&
      req.headers.origin &&
      !origins.has(req.headers.origin)
    ) {
      res.status(403).json({ message: '登录来源不匹配' });
      return;
    }
    const pub =
      req.path === '/api/health' ||
      req.path === '/api/auth/login' ||
      req.path === '/api/auth/register' ||
      (req.method === 'PUT' && /^\/api\/media-put\/[a-f\d-]+$/i.test(req.path));
    if (pub) {
      next();
      return;
    }
    const cookie = req.headers.cookie
      ?.split(';')
      .map((k) => k.trim())
      .find((k) => k.startsWith('kkl_meeting='))
      ?.slice(12);
    const token = req.headers.authorization?.match(/^Bearer (\S+)$/)?.[1] || cookie;
    try {
      Object.assign(req, { user: await authenticate(token), meetingToken: token });
      next();
    } catch (e) {
      res
        .status(e instanceof HttpError ? e.status : 500)
        .json({ message: e instanceof HttpError ? e.message : '服务暂时不可用' });
    }
  });
  await app.listen(Number(process.env.PORT || 4720), process.env.API_LISTEN || '127.0.0.1');
  let busy = false;
  const timer = setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      await reconcileSessions();
    } catch (e: any) {
      console.error('session reconciliation', e.code ?? e.name);
    } finally {
      busy = false;
    }
  }, 5000);
  timer.unref();
  const shutdown = async () => {
    clearInterval(timer);
    await app.close();
    await (await startQueue()).stop();
    await pool.end();
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
  return app;
}
if (require.main === module)
  bootstrap().catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  });
