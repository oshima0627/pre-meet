'use client';

import { useState } from 'react';

// レポートの持ち出し導線。PDF出力は Phase 2 だが、それまで何も無いと
// 「商談直前に開く1枚」として使えないため、ブラウザ標準で完結する
// 「本文コピー」と「印刷（PDFで保存）」だけ先に用意する。
export function ReportActions({ companyName }: { companyName: string }) {
  const [copied, setCopied] = useState(false);

  // 画面の見た目ではなく本文テキストを渡す。営業がそのまま
  // メールやメモアプリへ貼れることを優先する。
  async function copy() {
    const main = document.querySelector('main');
    if (!main) return;
    // 操作ボタン自身や戻りリンクはコピー対象に含めない
    const clone = main.cloneNode(true) as HTMLElement;
    clone.querySelectorAll('.no-print, [data-copy-exclude]').forEach((n) => n.remove());
    const text = `${companyName} 商談前リサーチ（PreMeet）\n\n${(
      clone.innerText ?? ''
    ).trim()}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // クリップボード権限が無い環境（一部のブラウザ・非HTTPS）では諦める
      setCopied(false);
    }
  }

  const cls =
    'inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 shadow-sm transition hover:border-slate-400 hover:bg-slate-50';

  return (
    <div className="no-print flex shrink-0 gap-2" data-copy-exclude>
      <button type="button" onClick={copy} className={cls}>
        <span aria-hidden>📋</span>
        {copied ? 'コピーしました' : '本文をコピー'}
      </button>
      <button type="button" onClick={() => window.print()} className={cls}>
        <span aria-hidden>🖨️</span>
        印刷 / PDF
      </button>
    </div>
  );
}
