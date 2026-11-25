CREATE UNIQUE INDEX user_roles_single_owner_idx ON user_roles (role_code) WHERE role_code = 'super_admin';
