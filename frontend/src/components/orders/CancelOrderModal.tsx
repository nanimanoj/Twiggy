import { useState } from "react";

import { Button } from "../common/Button";
import { Modal } from "../common/Modal";

export function CancelOrderModal({
  open,
  orderNumber,
  isSubmitting,
  onClose,
  onConfirm,
}: {
  open: boolean;
  orderNumber: string;
  isSubmitting: boolean;
  onClose: () => void;
  onConfirm: (reason: string) => Promise<void>;
}) {
  const [reason, setReason] = useState("");

  return (
    <Modal open={open} onClose={onClose} title={`Cancel Order ${orderNumber}`}>
      <div className="space-y-4">
        <p className="text-sm text-ink-700">
          Are you sure you want to cancel this order? Orders can only be cancelled while in{" "}
          <strong>PLACED</strong> or <strong>CONFIRMED</strong> status.
        </p>
        <div>
          <label htmlFor="cancel-reason" className="mb-1 block text-xs font-semibold text-ink-700">
            Reason (optional)
          </label>
          <textarea
            id="cancel-reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            maxLength={300}
            rows={3}
            placeholder="e.g., Ordered by mistake"
            className="w-full rounded-xl border border-ink-300 px-3 py-2 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-200"
          />
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose} disabled={isSubmitting}>
            Keep Order
          </Button>
          <Button
            variant="danger"
            disabled={isSubmitting}
            onClick={() => onConfirm(reason.trim())}
          >
            {isSubmitting ? "Cancelling..." : "Confirm Cancel"}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
