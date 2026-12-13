import { defineConfig } from "vitest/config";

// 純粋関数の単体テスト（tests/）。e2e/ は拡張機能を読み込んだブラウザが要るので node --test で別に動かす
export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
  },
});
