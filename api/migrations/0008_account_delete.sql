-- Permite que o usuário apague a própria conta. Os dados financeiros caem junto
-- por "on delete cascade". O audit_log guarda só o registro de que a conta foi apagada.
grant delete on users to app_runtime;
