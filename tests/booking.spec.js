import crypto from "node:crypto";
import { expect, test } from "@playwright/test";

const runOffset = 30 + crypto.randomInt(20_000);

function futureDate(days) {
  const date = new Date();
  date.setDate(date.getDate() + days);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

test("用户可以查询会议室并完成预约", async ({ page }) => {
  const date = futureDate(runOffset);
  const uniqueTitle = `端到端评审 ${Date.now()}`;

  await page.goto("/");
  await expect(page.getByRole("heading", { name: /找一间刚刚好的/ })).toBeVisible();
  await expect(page.getByTestId("api-status")).toContainText("服务连接正常");

  await page.getByTestId("date-input").fill(date);
  await page.getByTestId("start-time").fill("10:00");
  await page.getByTestId("end-time").fill("11:00");
  await page.getByTestId("refresh-rooms").click();

  const room = page.getByTestId("room-card").filter({ hasText: "海棠厅" });
  await expect(room).toContainText("可预约");
  await room.getByRole("button", { name: "选择这间" }).click();

  await page.getByTestId("meeting-title").fill(uniqueTitle);
  await page.getByTestId("organizer").fill("自动测试");
  await page.getByTestId("submit-booking").click();

  await expect(page.getByTestId("toast")).toContainText("预约成功");
  await expect(page.getByTestId("reservation-list")).toContainText(uniqueTitle);
  await expect(room).toContainText("时段冲突");
});

test("用户可以取消预约并重新预约同一会议室和时段", async ({ page }) => {
  const date = futureDate(runOffset + 2);
  const uniqueTitle = `取消流程验证 ${Date.now()}`;
  const deleteRequests = [];
  page.on("request", (request) => {
    if (request.method() === "DELETE") {
      deleteRequests.push(request.url());
    }
  });

  await page.goto("/");
  await expect(page.getByRole("heading", { name: /找一间刚刚好的/ })).toBeVisible();
  await expect(page.getByTestId("api-status")).toContainText("服务连接正常");

  await page.getByTestId("date-input").fill(date);
  await page.getByTestId("start-time").fill("10:00");
  await page.getByTestId("end-time").fill("11:00");
  await page.getByTestId("refresh-rooms").click();

  const room = page.getByTestId("room-card").filter({ hasText: "海棠厅" });
  await expect(room).toContainText("可预约");
  await room.getByRole("button", { name: "选择这间" }).click();

  await page.getByTestId("meeting-title").fill(uniqueTitle);
  await page.getByTestId("organizer").fill("自动测试");
  await page.getByTestId("submit-booking").click();
  await expect(page.getByTestId("toast")).toContainText("预约成功");
  await expect(page.getByTestId("reservation-list")).toContainText(uniqueTitle);

  const cancelButton = page.getByRole("button", { name: `取消预约：${uniqueTitle}` });
  const modal = page.getByTestId("cancel-modal");

  await cancelButton.click();
  await expect(modal).toBeVisible();
  await expect(page.getByTestId("cancel-topic")).toHaveText(uniqueTitle);
  await expect(page.getByTestId("cancel-room")).toHaveText("海棠厅");
  await expect(page.getByTestId("cancel-time")).toHaveText("10:00–11:00");

  await page.getByTestId("dismiss-cancel").click();
  await expect(modal).toBeHidden();
  expect(deleteRequests).toHaveLength(0);
  await expect(page.getByTestId("reservation-list")).toContainText(uniqueTitle);

  await cancelButton.click();
  await expect(modal).toBeVisible();
  await expect(page.getByTestId("cancel-topic")).toHaveText(uniqueTitle);
  await page.getByTestId("confirm-cancel").click();

  await expect(page.getByTestId("toast")).toContainText("预约已取消");
  await expect(page.getByTestId("reservation-list")).not.toContainText(uniqueTitle);
  expect(deleteRequests).toHaveLength(1);
  expect(deleteRequests[0]).toContain("/api/reservations/");

  await expect(room).toContainText("可预约");
  await room.getByRole("button", { name: "选择这间" }).click();
  await page.getByTestId("meeting-title").fill(`${uniqueTitle} 续订`);
  await page.getByTestId("organizer").fill("自动测试");
  await page.getByTestId("submit-booking").click();
  await expect(page.getByTestId("toast")).toContainText("预约成功");
  await expect(page.getByTestId("reservation-list")).toContainText(`${uniqueTitle} 续订`);
});

test("重复删除同一预约第二次返回 404", async ({ request }) => {
  const date = futureDate(runOffset + 3);
  const created = await request.post("/api/reservations", {
    data: {
      roomId: "xinghe",
      date,
      startTime: "16:00",
      endTime: "17:00",
      organizer: "接口测试",
      title: `重复删除验证 ${Date.now()}`
    }
  });
  expect(created.status()).toBe(201);
  const { reservation } = await created.json();

  const first = await request.delete(`/api/reservations/${reservation.id}`);
  expect(first.status()).toBe(204);

  const second = await request.delete(`/api/reservations/${reservation.id}`);
  expect(second.status()).toBe(404);
  await expect(second.json()).resolves.toEqual({ error: "预约不存在或已取消" });
});

test("取消一条预约不会影响其他预约", async ({ request }) => {
  const date = futureDate(runOffset + 4);
  const timestamp = Date.now();
  const keepTitle = `保留会议 ${timestamp}`;
  const cancelTitle = `取消会议 ${timestamp}`;

  const first = await request.post("/api/reservations", {
    data: {
      roomId: "haitang",
      date,
      startTime: "09:00",
      endTime: "10:00",
      organizer: "接口测试",
      title: keepTitle
    }
  });
  expect(first.status()).toBe(201);

  const second = await request.post("/api/reservations", {
    data: {
      roomId: "xinghe",
      date,
      startTime: "09:00",
      endTime: "10:00",
      organizer: "接口测试",
      title: cancelTitle
    }
  });
  expect(second.status()).toBe(201);
  const { reservation: toCancel } = await second.json();

  const deleted = await request.delete(`/api/reservations/${toCancel.id}`);
  expect(deleted.status()).toBe(204);

  const list = await request.get(`/api/reservations?date=${date}`);
  expect(list.status()).toBe(200);
  const { reservations } = await list.json();
  const titles = reservations.map((item) => item.title);
  expect(titles).not.toContain(cancelTitle);
  expect(titles).toContain(keepTitle);

  const rooms = await request.get(`/api/rooms?date=${date}&startTime=09:00&endTime=10:00`);
  expect(rooms.status()).toBe(200);
  const { rooms: roomList } = await rooms.json();
  const xinghe = roomList.find((room) => room.id === "xinghe");
  expect(xinghe.available).toBe(true);
});

test("API 拒绝同一会议室的重叠预约", async ({ request }) => {
  const date = futureDate(runOffset + 1);
  const first = {
    roomId: "xinghe",
    date,
    startTime: "14:00",
    endTime: "15:00",
    organizer: "接口测试",
    title: "季度复盘"
  };

  const created = await request.post("/api/reservations", { data: first });
  expect(created.status()).toBe(201);

  const conflict = await request.post("/api/reservations", {
    data: {
      ...first,
      startTime: "14:30",
      endTime: "15:30",
      title: "冲突会议"
    }
  });

  expect(conflict.status()).toBe(409);
  await expect(conflict.json()).resolves.toMatchObject({
    error: expect.stringContaining("已被预约")
  });
});
