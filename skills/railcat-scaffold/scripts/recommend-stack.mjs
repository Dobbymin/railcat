#!/usr/bin/env node
const args = process.argv.slice(2);
const values = {};
for (let i = 0; i < args.length; i += 2) {
  const flag = args[i];
  if (!["--public", "--storage", "--login"].includes(flag) || flag in values || !["yes", "no"].includes(args[i + 1])) {
    console.error("Usage: recommend-stack.mjs --public yes|no --storage yes|no --login yes|no");
    process.exit(2);
  }
  values[flag] = args[i + 1];
}
if (Object.keys(values).length !== 3) {
  console.error("Usage: recommend-stack.mjs --public yes|no --storage yes|no --login yes|no");
  process.exit(2);
}
const isPublic = values["--public"] === "yes";
const storesData = values["--storage"] === "yes" || values["--login"] === "yes";
console.log(JSON.stringify({
  stack: isPublic ? "next" : "vite-react",
  db: storesData ? "sqlite-prisma" : null,
  auth: values["--login"] === "yes" ? "username-password" : null,
  reason: `${isPublic ? "검색과 링크 공유에 잘 보이도록 만듭니다." : "로그인 후 쓰는 도구나 개인용 화면에 맞게 만듭니다."} ${storesData ? "다시 켜도 필요한 정보는 이 컴퓨터에 저장합니다." : "서버에 따로 저장할 정보는 없습니다."}${values["--login"] === "yes" ? " 비밀번호를 잊으면 되찾을 수 없습니다." : ""}`,
}));
