-- Connected accounts (build -325). Additive: one nullable column.
--
-- oauth_tokens.tenantId: the Microsoft organization (tenant) endpoint this account signed in
-- through. A second Microsoft account can belong to another organization than the first, and its
-- token can only be renewed there. NULL = use the app registration's own tenant, as before.
ALTER TABLE `oauth_tokens` ADD `tenantId` varchar(128);
