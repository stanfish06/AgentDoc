# 架构

## 范围

房间与预订。

## 模块

| 模块 | 技术 |
| --- | --- |
| `backend/` | Java |

## 存储

PostgreSQL，只由 `backend/` 写入（D1）。

## 流程

### 预订

```mermaid
sequenceDiagram
    web->>backend: POST /bookings
```

## 角色与权限

会员预订；管理员取消。

## 待定问题

1. 退款规则。
