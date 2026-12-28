import '@fontsource-variable/hanken-grotesk/index.css';
import '@fontsource-variable/noto-sans-sc/index.css';
import './globals.css';
import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { Toaster } from '@/components/toast';

export const metadata: Metadata = {
  title: { default: 'ArchFlow Studio', template: '%s | ArchFlow Studio' },
  description: '设计团队 AI 工作流平台',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="zh-CN">
      <body className="min-h-dvh antialiased">
        {children}
        <Toaster />
      </body>
    </html>
  );
}
