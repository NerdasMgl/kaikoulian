const api = (process.env.MEETING_API_ORIGIN || 'http://127.0.0.1:4720').replace(/\/$/, '');
const mount = (process.env.NEXT_PUBLIC_MEETING_BASE_PATH || '').replace(/\/$/, '');
export default {
  basePath: mount,
  typescript: {tsconfigPath:process.env.MEETING_WEB_TSCONFIG || 'tsconfig.json'},
  distDir: process.env.MEETING_WEB_DIST || '.next',
  poweredByHeader: false,
  allowedDevOrigins: ['127.0.0.1'],
  devIndicators: false,
  experimental: {proxyClientMaxBodySize: '130mb'},
  async rewrites() {return [{source: '/api/:path*', destination: api + '/api/:path*'}];}
};
