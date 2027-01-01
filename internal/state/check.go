package state

// Check is one recorded verification. ID and At are set by AddCheck.
type Check struct {
	ID          int64
	Run, Task   string
	Name        string
	Result      string
	Source      string
	Command     string
	Reason      string
	Version     string
	Log         string // relative to Store.Dir
	At          int64
	Invalidated bool
}

func (tx *Tx) AddCheck(c Check) error {
	_, err := tx.Exec(`INSERT INTO checks (run_id, task_id, name, result, source, command, reason, target_version, log, at, invalidated)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		c.Run, c.Task, c.Name, c.Result, c.Source, c.Command, c.Reason, c.Version, c.Log, tx.Now.UnixMilli(), c.Invalidated)
	return err
}

// Checks returns the records of one task, or with no run all of the project,
// oldest first.
func (tx *Tx) Checks(run, task string) ([]Check, error) {
	rows, err := tx.Query(`SELECT id, run_id, task_id, name, result, source, command, reason, target_version, log, at, invalidated
		FROM checks WHERE ?1 = '' OR (run_id = ?1 AND task_id = ?2) ORDER BY id`, run, task)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var all []Check
	for rows.Next() {
		var c Check
		if err := rows.Scan(&c.ID, &c.Run, &c.Task, &c.Name, &c.Result, &c.Source, &c.Command, &c.Reason, &c.Version, &c.Log, &c.At, &c.Invalidated); err != nil {
			return nil, err
		}
		all = append(all, c)
	}
	return all, rows.Err()
}
