# 设计决定

| ID | 决定 | 替代方案 |
| --- | --- | --- |
| D1 | 后端是唯一的数据库写入者 | web 直接写入 |
| D2 | PostgreSQL | MySQL |
| D3 | React 与 TanStack Router | Next.js |

## D1. 后端是唯一的数据库写入者

背景：预订规则只在一处执行。

## D2. PostgreSQL

决定：PostgreSQL 17。

## D3. React 与 TanStack Router

决定：客户端渲染。
