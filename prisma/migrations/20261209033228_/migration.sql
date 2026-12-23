-- DropForeignKey
ALTER TABLE "admin_users" DROP CONSTRAINT "admin_users_group_id_fkey";

-- DropForeignKey
ALTER TABLE "landing_pages" DROP CONSTRAINT "landing_pages_group_id_fkey";

-- DropForeignKey
ALTER TABLE "orders" DROP CONSTRAINT "orders_group_id_fkey";

-- DropForeignKey
ALTER TABLE "products" DROP CONSTRAINT "products_group_id_fkey";

-- AddForeignKey
ALTER TABLE "products" ADD CONSTRAINT "products_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "AccessGroup"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "landing_pages" ADD CONSTRAINT "landing_pages_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "AccessGroup"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "AccessGroup"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "admin_users" ADD CONSTRAINT "admin_users_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "AccessGroup"("id") ON DELETE SET NULL ON UPDATE CASCADE;
