# my-library

로컬 크롤러(`crawler/`)가 딸린 정적 웹앱이다.

작업 전에 [specs/constitution.md](specs/constitution.md)를 읽는다.

## 읽기 규칙 (토큰 절약)

- 고칠 곳은 [specs/codemap.md](specs/codemap.md)에서 찾는다.
- `app.js`, `style.css`, `crawler/test_collector.py`는 통째로 읽지 않는다. 이름으로 검색하고 그 범위만 읽는다.
- plan에 고칠 함수 이름이 있으면 그 밖은 필요할 때만 읽는다.
- spec과 plan은 각각 60줄 안으로 쓴다.
- 테스트는 관련 파일만 `-q`로 돌린다. 화면 확인은 스크린샷보다 텍스트 읽기를 먼저 쓴다.
- 서브에이전트와 병렬 세션은 사용자가 요청할 때만 쓴다.
- 함수를 새로 만들거나 이름을 바꿔 코드 지도가 어긋나면 같은 커밋에서 고친다.

## Output rules (token saving)

- Never print backup JSON, JSONL or database contents in full. Use a script to print counts and only the fields you need.
- For SQLite, run `COUNT(*)` first, then select only the needed columns with `LIMIT 10`.
- For git, start with `log --oneline -5` and `diff --stat`, then open only the files you need.
- Trim long command output with `-q`, `head`, `tail` or `cut`.
- In the browser, query only the elements you are checking.

## 흐름

새 기능, 동작 변경, 저장 데이터 형식 변경은 [specs/README.md](specs/README.md)의 순서(spec → plan → tasks → 구현 → 검증)를 따르고, spec과 plan은 각각 사용자의 승인을 받은 뒤 다음 단계로 간다.
