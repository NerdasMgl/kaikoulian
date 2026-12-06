import type {Metadata} from 'next';
import './globals.css';
export const metadata:Metadata={title:'开口练 · 面试练习',description:'练习面试作答，回听原声，查看逐题点评与改写。'};
export default function RootLayout({children}:{children:React.ReactNode}){return <html lang="zh-CN"><body>{children}</body></html>}
