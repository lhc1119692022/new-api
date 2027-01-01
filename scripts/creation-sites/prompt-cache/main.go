// Command prompt-cache previews an existing fleet without running startup migrations.
// After backup, use -apply <version> during a quiet window to commit the reviewed set.
package main

import (
	"errors"
	"flag"
	"fmt"
	"os"
	"strconv"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/model_setting"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

func main() {
	apply := flag.String("apply", "", "apply only this preview version")
	flag.Parse()
	if flag.NArg() != 0 {
		flag.Usage()
		os.Exit(2)
	}
	if err := run(*apply); err != nil {
		fmt.Fprintln(os.Stderr, "prompt cache rollout aborted:", err)
		os.Exit(1)
	}
}

func run(expected string) error {
	db, err := model.OpenMaintenanceDatabase(expected != "")
	if err != nil {
		return err
	}
	conn, err := db.DB()
	if err != nil {
		return errors.New("cannot access maintenance database")
	}
	defer conn.Close()
	model.DB = db.Session(&gorm.Session{Logger: logger.Discard})
	// Read only the relevant global option, not unrelated credentials or plugin configuration.
	var option model.Option
	result := model.DB.Where(&model.Option{Key: "global.pass_through_request_enabled"}).Limit(1).Find(&option)
	if result.Error != nil {
		return errors.New("cannot check global passthrough")
	}
	if result.RowsAffected != 0 {
		value, err := strconv.ParseBool(option.Value)
		if err != nil {
			return errors.New("invalid global passthrough option")
		}
		model_setting.GetGlobalSettings().PassThroughRequestEnabled = value
	}
	plan, err := service.RolloutPromptCache(expected)
	if err != nil {
		return err
	}
	encoded, err := common.Marshal(plan)
	if err != nil {
		return err
	}
	fmt.Println(string(encoded))
	return nil
}
