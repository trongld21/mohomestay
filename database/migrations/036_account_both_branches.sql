-- Grant both branches to existing staff, keeping account state and feature permissions.
UPDATE accounts SET branch_id = 3 WHERE branch_id IN (1, 2);
