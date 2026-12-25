import { Order } from "../models/Order.js";

const transitions: Record<string, string> = {
  PLACED: "ACCEPTED",
  ACCEPTED: "PREPARING",
  PREPARING: "OUT_FOR_DELIVERY",
  OUT_FOR_DELIVERY: "DELIVERED"
};

let timer: ReturnType<typeof setInterval> | undefined;
let isRunning = false;

async function advanceOrders(): Promise<void> {
  if (isRunning) return;

  isRunning = true;

  try {
    const orders = await Order.find({
      status: {
        $in: Object.keys(transitions)
      }
    })
      .select("_id status")
      .limit(100)
      .lean();

    for (const order of orders) {
      const nextStatus = transitions[order.status];

      if (!nextStatus) continue;

      const result = await Order.updateOne(
        {
          _id: order._id,
          status: order.status
        },
        {
          $set: {
            status: nextStatus
          },
          $push: {
            status_history: {
              status: nextStatus,
              at: new Date(),
              note: "Automatic order-status simulation."
            }
          }
        }
      );

      if (result.modifiedCount === 1) {
        console.log(
          `Order ${order._id}: ${order.status} -> ${nextStatus}`
        );
      }
    }
  } catch (error) {
    console.error("Order simulator failed:", error);
  } finally {
    isRunning = false;
  }
}

export function startOrderSimulator(): void {
  if (timer) return;

  const configuredInterval = Number(
    process.env.ORDER_SIMULATOR_INTERVAL_MS ?? 30000
  );

  const interval = Number.isFinite(configuredInterval)
    ? Math.max(5000, configuredInterval)
    : 30000;

  timer = setInterval(() => {
    void advanceOrders();
  }, interval);

  timer.unref();

  console.log(
    `Order simulator started. Interval: ${interval}ms`
  );
}

export function stopOrderSimulator(): void {
  if (timer) {
    clearInterval(timer);
    timer = undefined;
  }
}
